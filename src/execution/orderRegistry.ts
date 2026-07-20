import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { OpenOrder, TrackedOrder } from '../types.js';

const trackedOrderSchema = z.object({
  clientOrderId: z.string(),
  orderId: z.number().int(),
  symbol: z.string(),
  side: z.enum(['bid', 'ask']),
  level: z.number().int().nonnegative(),
  price: z.string(),
  amount: z.string(),
  createdAt: z.number().int(),
});

const registryFileSchema = z.object({
  version: z.literal(1),
  orders: z.array(trackedOrderSchema),
});

interface OpenOrderWithClientId extends OpenOrder {
  client_order_id: string;
}

export class OrderRegistry {
  private readonly orders = new Map<string, TrackedOrder>();

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = registryFileSchema.parse(JSON.parse(raw) as unknown);
      parsed.orders.forEach((order) =>
        this.orders.set(order.clientOrderId, order),
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw error;
    }
  }

  list(symbol?: string): TrackedOrder[] {
    const orders = [...this.orders.values()];
    return symbol ? orders.filter((order) => order.symbol === symbol) : orders;
  }

  async add(order: TrackedOrder): Promise<void> {
    this.orders.set(order.clientOrderId, order);
    await this.save();
  }

  async remove(clientOrderId: string): Promise<void> {
    if (!this.orders.delete(clientOrderId)) return;
    await this.save();
  }

  async reconcile(
    openOrders: OpenOrder[],
    now: number,
    acknowledgementGraceMs: number,
  ): Promise<void> {
    const openByClientId = new Map(
      openOrders
        .filter(
          (order): order is OpenOrderWithClientId =>
            typeof order.client_order_id === 'string',
        )
        .map((order) => [order.client_order_id, order]),
    );
    let changed = false;

    for (const [clientOrderId, tracked] of this.orders) {
      const open = openByClientId.get(clientOrderId);
      if (open && tracked.orderId !== open.order_id) {
        this.orders.set(clientOrderId, {
          ...tracked,
          orderId: open.order_id,
        });
        changed = true;
      } else if (!open && now - tracked.createdAt > acknowledgementGraceMs) {
        this.orders.delete(clientOrderId);
        changed = true;
      }
    }
    if (changed) await this.save();
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.tmp`;
    const data = {
      version: 1,
      orders: [...this.orders.values()],
    } as const;
    await writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(temporaryPath, this.filePath);
  }
}
