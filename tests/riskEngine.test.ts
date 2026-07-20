import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { RiskEngine } from '../src/risk/riskEngine.js';
import type { AccountInfo, BookState } from '../src/types.js';

const now = 1_750_000_000_000;
const book: BookState = {
  symbol: 'BTC',
  bids: [{ p: '99990', a: '1', n: 1 }],
  asks: [{ p: '100010', a: '1', n: 1 }],
  exchangeTimestamp: now,
  receivedAt: now,
};
const account: AccountInfo = {
  account_equity: '1000',
  available_to_spend: '900',
  available_to_withdraw: '900',
  balance: '1000',
  fee_level: 1,
  maker_fee: '0',
  taker_fee: '0.0004',
  orders_count: 0,
  pending_balance: '0',
  positions_count: 0,
  stop_orders_count: 0,
  total_margin_used: '0',
  cross_mmr: '100',
  updated_at: now,
};

describe('RiskEngine', () => {
  const stateFile = () => join(tmpdir(), `pacifica-risk-${randomUUID()}.json`);

  it('accepts a healthy live account and fresh market', async () => {
    const config = loadConfig({
      DRY_RUN: 'false',
      PACIFICA_ACCOUNT: 'account',
      PACIFICA_AGENT_PRIVATE_KEY: 'configured-at-runtime',
    });
    const decision = await new RiskEngine(config, stateFile()).evaluate({
      now,
      connected: true,
      consecutiveErrors: 0,
      book,
      account,
      openOrders: [],
    });

    expect(decision.ok).toBe(true);
    expect(decision.metrics.marginBufferRatio).toBe(10);
  });

  it('halts on stale data, excess inventory, and low margin buffer', async () => {
    const config = loadConfig({
      DRY_RUN: 'false',
      PACIFICA_ACCOUNT: 'account',
      PACIFICA_AGENT_PRIVATE_KEY: 'configured-at-runtime',
      MAX_POSITION_NOTIONAL_USD: '100',
      MIN_MARGIN_BUFFER_RATIO: '2',
      MARKET_DATA_STALE_MS: '1000',
    });
    const decision = await new RiskEngine(config, stateFile()).evaluate({
      now,
      connected: true,
      consecutiveErrors: 0,
      book: { ...book, receivedAt: now - 2_000 },
      position: {
        symbol: 'BTC',
        side: 'bid',
        amount: '0.01',
        entry_price: '100000',
        margin: '20',
        liq_tick: 0,
        adl_tick: 0,
        funding: '0',
        isolated: false,
      },
      account: { ...account, account_equity: '150', cross_mmr: '100' },
      openOrders: [],
    });

    expect(decision.ok).toBe(false);
    expect(decision.reasons).toEqual(
      expect.arrayContaining([
        'stale_orderbook',
        'position_limit_exceeded',
        'margin_buffer_too_low',
      ]),
    );
  });
});
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
