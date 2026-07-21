import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { QuoteEngine } from '../src/strategy/quoteEngine.js';
import type { MarketInfo, QuoteContext } from '../src/types.js';

const market: MarketInfo = {
  symbol: 'BTC',
  tick_size: '1',
  min_tick: '0',
  max_tick: '1000000',
  lot_size: '0.001',
  max_leverage: 50,
  isolated_only: false,
  min_order_size: '10',
  max_order_size: '5000000',
  funding_rate: '0',
  next_funding_rate: '0',
  created_at: 0,
  instrument_type: 'perpetual',
};

function context(): QuoteContext {
  return {
    market,
    makerFeeRate: 0,
    book: {
      symbol: 'BTC',
      bids: [{ p: '99', a: '10', n: 1 }],
      asks: [{ p: '101', a: '10', n: 1 }],
      exchangeTimestamp: 1,
      receivedAt: 1,
    },
  };
}

describe('QuoteEngine', () => {
  it('generates tick- and lot-aligned two-sided ALO quotes', () => {
    const config = loadConfig({
      ORDER_NOTIONAL_USD: '25',
      QUOTE_LEVELS: '2',
      BASE_HALF_SPREAD_BPS: '8',
      LEVEL_SPACING_BPS: '6',
      ORACLE_WEIGHT: '0',
    });
    const decision = new QuoteEngine(config).generate(context(), 1);

    expect(decision.fairPrice).toBe(100);
    expect(decision.quotes).toHaveLength(4);
    expect(decision.quotes.map((quote) => quote.key)).toEqual([
      'bid-0',
      'ask-0',
      'bid-1',
      'ask-1',
    ]);
    for (const quote of decision.quotes) {
      expect(Number(quote.price) % 1).toBe(0);
      expect(Number(quote.amount) * 1_000).toBeCloseTo(
        Math.round(Number(quote.amount) * 1_000),
      );
      expect(quote.notionalUsd).toBeGreaterThanOrEqual(10);
    }
  });

  it('suppresses inventory-increasing quotes at the hard limit', () => {
    const config = loadConfig({
      MAX_POSITION_NOTIONAL_USD: '100',
      ORACLE_WEIGHT: '0',
    });
    const input = context();
    input.position = {
      symbol: 'BTC',
      side: 'bid',
      amount: '1',
      entry_price: '100',
      margin: '10',
      liq_tick: 0,
      adl_tick: 0,
      funding: '0',
      isolated: false,
    };
    const decision = new QuoteEngine(config).generate(input, 1);

    expect(decision.inventoryRatio).toBe(1);
    expect(decision.quotes.every((quote) => quote.side === 'ask')).toBe(true);
  });

  it('leans toward short inventory when positive funding pays shorts', () => {
    const config = loadConfig({
      ORACLE_WEIGHT: '0',
      BOOK_IMBALANCE_SKEW_BPS: '0',
      FUNDING_HORIZON_HOURS: '4',
      FUNDING_SKEW_MULTIPLIER: '1',
    });
    const neutral = new QuoteEngine(config).generate(context(), 1);
    const fundedContext = context();
    fundedContext.priceInfo = {
      symbol: 'BTC',
      funding: '0',
      next_funding: '0.0001',
      oracle: '100',
      mark: '100',
      open_interest: '1',
      volume_24h: '1',
      yesterday_price: '100',
    };
    const funded = new QuoteEngine(config).generate(fundedContext, 1);

    expect(funded.fundingSkewBps).toBe(4);
    expect(funded.reservationPrice).toBeLessThan(neutral.reservationPrice);
  });

  it('uses weighted multi-level depth to adjust fair value', () => {
    const config = loadConfig({
      ORACLE_WEIGHT: '0',
      FUNDING_SKEW_MULTIPLIER: '0',
      BOOK_IMBALANCE_LEVELS: '2',
      BOOK_IMBALANCE_SKEW_BPS: '10',
    });
    const input = context();
    input.book.bids.push({ p: '98', a: '20', n: 1 });
    input.book.asks.push({ p: '102', a: '1', n: 1 });
    const decision = new QuoteEngine(config).generate(input, 1);

    expect(decision.bookImbalance).toBeGreaterThan(0);
    expect(decision.fairPrice).toBeGreaterThan(decision.microPrice);
  });
});
