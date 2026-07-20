import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { BotConfig } from '../config.js';
import type {
  AccountInfo,
  BookState,
  OpenOrder,
  Position,
  PriceInfo,
} from '../types.js';

export interface RiskInput {
  now: number;
  connected: boolean;
  consecutiveErrors: number;
  book?: BookState;
  priceInfo?: PriceInfo;
  position?: Position;
  account?: AccountInfo;
  openOrders: OpenOrder[];
}

export interface RiskMetrics {
  bookAgeMs: number;
  positionNotionalUsd: number;
  openOrderNotionalUsd: number;
  equityUsd: number;
  dailyLossUsd: number;
  marginBufferRatio: number;
  oracleDeviationBps: number;
}

export interface RiskDecision {
  ok: boolean;
  reasons: string[];
  metrics: RiskMetrics;
}

const riskStateSchema = z.object({
  version: z.literal(1),
  account: z.string(),
  utcDay: z.string(),
  baselineEquity: z.number().nonnegative(),
});

type RiskState = z.infer<typeof riskStateSchema>;

function signedPositionNotional(position: Position | undefined, price: number) {
  if (!position) return 0;
  const sign = position.side === 'bid' ? 1 : -1;
  return sign * Number(position.amount) * price;
}

function openOrderNotional(orders: OpenOrder[]): number {
  return orders.reduce((total, order) => {
    const remaining =
      Number(order.initial_amount) -
      Number(order.filled_amount) -
      Number(order.cancelled_amount);
    return total + Math.max(remaining, 0) * Number(order.price);
  }, 0);
}

function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export class RiskEngine {
  private state: RiskState | undefined;
  private stateLoaded = false;

  constructor(
    private readonly config: BotConfig,
    private readonly stateFile: string,
  ) {}

  async evaluate(input: RiskInput): Promise<RiskDecision> {
    await this.ensureDailyBaseline(input.account, input.now);
    const reasons: string[] = [];
    const bestBid = Number(input.book?.bids[0]?.p ?? 0);
    const bestAsk = Number(input.book?.asks[0]?.p ?? 0);
    const midPrice =
      bestBid > 0 && bestAsk > bestBid ? (bestBid + bestAsk) / 2 : 0;
    const bookAgeMs = input.book
      ? Math.max(input.now - input.book.receivedAt, 0)
      : Number.POSITIVE_INFINITY;
    const positionNotionalUsd = signedPositionNotional(
      input.position,
      midPrice,
    );
    const openOrderNotionalUsd = openOrderNotional(input.openOrders);
    const equityUsd = Number(input.account?.account_equity ?? 0);
    const crossMmr = Number(input.account?.cross_mmr ?? 0);
    const marginBufferRatio =
      crossMmr > 0 ? equityUsd / crossMmr : Number.POSITIVE_INFINITY;
    const oracle = Number(input.priceInfo?.oracle ?? 0);
    const oracleDeviationBps =
      midPrice > 0 && oracle > 0
        ? (Math.abs(midPrice - oracle) / oracle) * 10_000
        : 0;

    const dailyLossUsd = Math.max(
      (this.state?.baselineEquity ?? equityUsd) - equityUsd,
      0,
    );

    if (!input.connected) reasons.push('websocket_disconnected');
    if (!input.book) reasons.push('missing_orderbook');
    if (bookAgeMs > this.config.marketDataStaleMs) {
      reasons.push('stale_orderbook');
    }
    if (!(bestBid > 0 && bestAsk > bestBid)) {
      reasons.push('invalid_or_crossed_orderbook');
    }
    if (Math.abs(positionNotionalUsd) > this.config.maxPositionNotionalUsd) {
      reasons.push('position_limit_exceeded');
    }
    if (openOrderNotionalUsd > this.config.maxOpenOrderNotionalUsd) {
      reasons.push('open_order_limit_exceeded');
    }
    if (oracleDeviationBps > this.config.maxOracleDeviationBps) {
      reasons.push('oracle_deviation_exceeded');
    }
    if (input.consecutiveErrors >= this.config.maxConsecutiveErrors) {
      reasons.push('consecutive_error_limit_exceeded');
    }

    if (!this.config.dryRun) {
      if (!input.account) {
        reasons.push('missing_account_snapshot');
      } else {
        if (equityUsd < this.config.minAccountEquityUsd) {
          reasons.push('minimum_equity_breached');
        }
        if (dailyLossUsd > this.config.maxDailyLossUsd) {
          reasons.push('daily_loss_limit_exceeded');
        }
        if (marginBufferRatio < this.config.minMarginBufferRatio) {
          reasons.push('margin_buffer_too_low');
        }
      }
    }

    return {
      ok: reasons.length === 0,
      reasons,
      metrics: {
        bookAgeMs,
        positionNotionalUsd,
        openOrderNotionalUsd,
        equityUsd,
        dailyLossUsd,
        marginBufferRatio,
        oracleDeviationBps,
      },
    };
  }

  private async ensureDailyBaseline(
    account: AccountInfo | undefined,
    now: number,
  ): Promise<void> {
    if (this.config.dryRun || !account || !this.config.account) return;
    if (!this.stateLoaded) {
      try {
        const raw = await readFile(this.stateFile, 'utf8');
        this.state = riskStateSchema.parse(JSON.parse(raw) as unknown);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') throw error;
      }
      this.stateLoaded = true;
    }

    const day = utcDay(now);
    if (
      this.state?.utcDay === day &&
      this.state.account === this.config.account
    ) {
      return;
    }
    this.state = {
      version: 1,
      account: this.config.account,
      utcDay: day,
      baselineEquity: Number(account.account_equity),
    };
    await this.saveState();
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    await mkdir(dirname(this.stateFile), { recursive: true });
    const temporaryPath = `${this.stateFile}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(this.state, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporaryPath, this.stateFile);
  }
}
