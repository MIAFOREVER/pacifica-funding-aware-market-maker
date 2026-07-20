import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { Logger } from 'pino';
import type { BotConfig } from '../config.js';
import type { DesiredQuote, OpenOrder, TrackedOrder } from '../types.js';
import type { BatchAction, BatchResult } from '../pacifica/types.js';
import type { PacificaRestClient } from '../pacifica/restClient.js';
import type { PacificaSigner } from '../pacifica/signer.js';
import type { OrderRegistry } from './orderRegistry.js';

export interface ExecutionStats {
  created: number;
  cancelled: number;
  failed: number;
}

interface ManagedOpenOrder {
  tracked: TrackedOrder;
  open: OpenOrder;
}

function priceDriftBps(current: string | number, target: string): number {
  const currentPrice = new Decimal(current);
  if (currentPrice.lte(0)) return Number.POSITIVE_INFINITY;
  return currentPrice
    .minus(target)
    .abs()
    .div(currentPrice)
    .mul(10_000)
    .toNumber();
}

function quoteSignature(quotes: DesiredQuote[]): string {
  return quotes
    .map((quote) => `${quote.key}:${quote.price}:${quote.amount}`)
    .join('|');
}

export class OrderManager {
  private lastDryRunSignature = '';

  constructor(
    private readonly config: BotConfig,
    private readonly rest: PacificaRestClient,
    private readonly registry: OrderRegistry,
    private readonly logger: Logger,
    private readonly signer?: PacificaSigner,
  ) {}

  async reconcile(
    desired: DesiredQuote[],
    openOrders: OpenOrder[],
    now = Date.now(),
  ): Promise<ExecutionStats> {
    if (this.config.dryRun) {
      const signature = quoteSignature(desired);
      if (signature !== this.lastDryRunSignature) {
        this.logger.info({ quotes: desired }, 'Dry-run quote plan');
        this.lastDryRunSignature = signature;
      }
      return { created: 0, cancelled: 0, failed: 0 };
    }
    const signer = this.requireSigner();
    await this.registry.reconcile(openOrders, now, this.config.orderAckGraceMs);

    const managed = this.managedOpenOrders(openOrders);
    const desiredByKey = new Map(desired.map((quote) => [quote.key, quote]));
    const recordsByKey = new Map(
      this.registry
        .list(this.config.symbol)
        .map((order) => [`${order.side}-${order.level}`, order]),
    );
    const managedByKey = new Map(
      managed.map((entry) => [
        `${entry.tracked.side}-${entry.tracked.level}`,
        entry,
      ]),
    );
    const keepKeys = new Set<string>();
    const cancelEntries: ManagedOpenOrder[] = [];

    for (const [key, entry] of managedByKey) {
      const target = desiredByKey.get(key);
      if (
        target &&
        priceDriftBps(entry.open.price, target.price) <
          this.config.repriceThresholdBps &&
        entry.open.initial_amount === target.amount
      ) {
        keepKeys.add(key);
      } else {
        cancelEntries.push(entry);
      }
    }

    for (const [key] of recordsByKey) {
      if (!managedByKey.has(key)) keepKeys.add(key);
    }

    const stats: ExecutionStats = { created: 0, cancelled: 0, failed: 0 };
    const cancelledKeys = await this.cancelEntries(
      cancelEntries,
      signer,
      stats,
    );
    cancelledKeys.forEach((key) => keepKeys.delete(key));
    cancelEntries
      .filter((entry) => !cancelledKeys.has(this.keyFor(entry.tracked)))
      .forEach((entry) => keepKeys.add(this.keyFor(entry.tracked)));

    const createQuotes = desired.filter((quote) => !keepKeys.has(quote.key));
    await this.createQuotes(createQuotes, signer, stats, now);
    return stats;
  }

  async cancelTracked(openOrders: OpenOrder[]): Promise<ExecutionStats> {
    if (this.config.dryRun) {
      return { created: 0, cancelled: 0, failed: 0 };
    }
    const signer = this.requireSigner();
    const stats: ExecutionStats = { created: 0, cancelled: 0, failed: 0 };
    await this.cancelEntries(this.managedOpenOrders(openOrders), signer, stats);
    return stats;
  }

  private managedOpenOrders(openOrders: OpenOrder[]): ManagedOpenOrder[] {
    const trackedByClientId = new Map(
      this.registry
        .list(this.config.symbol)
        .map((order) => [order.clientOrderId, order]),
    );
    return openOrders.flatMap((open) => {
      const clientOrderId = open.client_order_id;
      const tracked = clientOrderId
        ? trackedByClientId.get(clientOrderId)
        : undefined;
      return tracked ? [{ tracked, open }] : [];
    });
  }

  private async cancelEntries(
    entries: ManagedOpenOrder[],
    signer: PacificaSigner,
    stats: ExecutionStats,
  ): Promise<Set<string>> {
    const cancelledKeys = new Set<string>();
    for (let offset = 0; offset < entries.length; offset += 10) {
      const chunk = entries.slice(offset, offset + 10);
      const actions: BatchAction[] = chunk.map((entry) => ({
        type: 'Cancel',
        data: signer.signCancel({
          symbol: entry.tracked.symbol,
          order_id: entry.open.order_id,
        }),
      }));
      const results = await this.rest.batchOrders(actions);
      for (let index = 0; index < chunk.length; index += 1) {
        const entry = chunk[index];
        const result = results[index];
        if (!entry) continue;
        if (result?.success) {
          await this.registry.remove(entry.tracked.clientOrderId);
          cancelledKeys.add(this.keyFor(entry.tracked));
          stats.cancelled += 1;
        } else {
          stats.failed += 1;
          this.logger.warn(
            {
              orderId: entry.open.order_id,
              error: result?.error ?? 'missing batch result',
            },
            'Order cancellation failed',
          );
        }
      }
    }
    return cancelledKeys;
  }

  private async createQuotes(
    quotes: DesiredQuote[],
    signer: PacificaSigner,
    stats: ExecutionStats,
    now: number,
  ): Promise<void> {
    for (let offset = 0; offset < quotes.length; offset += 10) {
      const chunk = quotes.slice(offset, offset + 10);
      const clientOrderIds = chunk.map(() => randomUUID());
      const actions: BatchAction[] = chunk.map((quote, index) => ({
        type: 'Create',
        data: signer.signCreate({
          symbol: this.config.symbol,
          price: quote.price,
          reduce_only: false,
          amount: quote.amount,
          side: quote.side,
          tif: 'ALO',
          client_order_id: clientOrderIds[index] as string,
        }),
      }));
      const results = await this.rest.batchOrders(actions);
      await this.recordCreates(chunk, clientOrderIds, results, stats, now);
    }
  }

  private async recordCreates(
    quotes: DesiredQuote[],
    clientOrderIds: string[],
    results: BatchResult[],
    stats: ExecutionStats,
    now: number,
  ): Promise<void> {
    for (let index = 0; index < quotes.length; index += 1) {
      const quote = quotes[index];
      const clientOrderId = clientOrderIds[index];
      const result = results[index];
      if (!quote || !clientOrderId) continue;
      if (result?.success) {
        await this.registry.add({
          clientOrderId,
          orderId: result.order_id ?? 0,
          symbol: this.config.symbol,
          side: quote.side,
          level: quote.level,
          price: quote.price,
          amount: quote.amount,
          createdAt: now,
        });
        stats.created += 1;
      } else {
        stats.failed += 1;
        this.logger.warn(
          {
            quote,
            error: result?.error ?? 'missing batch result',
          },
          'Order creation failed',
        );
      }
    }
  }

  private keyFor(order: TrackedOrder): string {
    return `${order.side}-${order.level}`;
  }

  private requireSigner(): PacificaSigner {
    if (!this.signer) {
      throw new Error('Live order manager requires a Pacifica signer');
    }
    return this.signer;
  }
}
