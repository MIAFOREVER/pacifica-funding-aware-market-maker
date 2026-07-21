import { Decimal } from 'decimal.js';
import type { BotConfig } from '../config.js';
import type { DesiredQuote, OrderSide, QuoteContext } from '../types.js';
import { EwmaVolatility } from './volatility.js';

export interface QuoteDecision {
  quotes: DesiredQuote[];
  fairPrice: number;
  microPrice: number;
  volatilityBps: number;
  inventoryNotionalUsd: number;
  inventoryRatio: number;
  halfSpreadBps: number;
  reservationPrice: number;
  bookImbalance: number;
  bookImbalanceSkewBps: number;
  fundingSkewBps: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function roundToStep(
  value: Decimal,
  step: Decimal,
  mode: Decimal.Rounding,
): Decimal {
  return value.div(step).toDecimalPlaces(0, mode).mul(step);
}

function formatToStep(value: Decimal, step: Decimal): string {
  return value.toFixed(Math.max(step.decimalPlaces(), 0));
}

function signedPositionAmount(context: QuoteContext): number {
  if (!context.position) return 0;
  const amount = Number(context.position.amount);
  return context.position.side === 'bid' ? amount : -amount;
}

function weightedBookImbalance(context: QuoteContext, levels: number): number {
  let bidDepth = 0;
  let askDepth = 0;
  for (let index = 0; index < levels; index += 1) {
    const weight = 1 / (index + 1);
    bidDepth += Number(context.book.bids[index]?.a ?? 0) * weight;
    askDepth += Number(context.book.asks[index]?.a ?? 0) * weight;
  }
  const total = bidDepth + askDepth;
  return total > 0 ? clamp((bidDepth - askDepth) / total, -1, 1) : 0;
}

export class QuoteEngine {
  private readonly volatility: EwmaVolatility;

  constructor(private readonly config: BotConfig) {
    this.volatility = new EwmaVolatility(config.volatilityHalfLifeMs);
  }

  generate(context: QuoteContext, now = Date.now()): QuoteDecision {
    const bestBid = context.book.bids[0];
    const bestAsk = context.book.asks[0];
    if (!bestBid || !bestAsk) {
      throw new Error('Order book has no best bid or ask');
    }

    const bidPrice = Number(bestBid.p);
    const askPrice = Number(bestAsk.p);
    const bidAmount = Number(bestBid.a);
    const askAmount = Number(bestAsk.a);
    if (
      ![bidPrice, askPrice, bidAmount, askAmount].every(Number.isFinite) ||
      bidPrice <= 0 ||
      askPrice <= bidPrice ||
      bidAmount < 0 ||
      askAmount < 0
    ) {
      throw new Error('Order book top is invalid or crossed');
    }

    const midPrice = (bidPrice + askPrice) / 2;
    const depth = bidAmount + askAmount;
    const microPrice =
      depth > 0
        ? (askPrice * bidAmount + bidPrice * askAmount) / depth
        : midPrice;
    const oracle = Number(context.priceInfo?.oracle ?? 0);
    const oracleWeight =
      Number.isFinite(oracle) && oracle > 0 ? this.config.oracleWeight : 0;
    const anchorPrice = microPrice * (1 - oracleWeight) + oracle * oracleWeight;
    const bookImbalance = weightedBookImbalance(
      context,
      this.config.bookImbalanceLevels,
    );
    const bookImbalanceSkewBps =
      bookImbalance * this.config.bookImbalanceSkewBps;
    const fairPrice = anchorPrice * (1 + bookImbalanceSkewBps / 10_000);
    const volatilityBps = this.volatility.observe(fairPrice, now);
    const makerFeeBps = Math.max(context.makerFeeRate * 10_000, 0);
    const halfSpreadBps =
      this.config.baseHalfSpreadBps +
      volatilityBps * this.config.volatilitySpreadMultiplier +
      makerFeeBps;

    const inventoryNotionalUsd = signedPositionAmount(context) * fairPrice;
    const inventoryRatio = clamp(
      inventoryNotionalUsd / this.config.maxPositionNotionalUsd,
      -1.5,
      1.5,
    );
    const inventorySkewBps =
      inventoryRatio * this.config.inventorySkewBpsAtLimit;
    const nextFundingBps =
      Number(context.priceInfo?.next_funding ?? 0) * 10_000;
    const rawFundingSkewBps =
      nextFundingBps *
      this.config.fundingHorizonHours *
      this.config.fundingSkewMultiplier;
    const fundingSkewBps = clamp(
      rawFundingSkewBps,
      -this.config.maxFundingSkewBps,
      this.config.maxFundingSkewBps,
    );
    const reservationPrice =
      fairPrice * (1 - (inventorySkewBps + fundingSkewBps) / 10_000);

    const tick = new Decimal(context.market.tick_size);
    const lot = new Decimal(context.market.lot_size);
    const minNotional = Number(context.market.min_order_size);
    const maxNotional = Number(context.market.max_order_size);
    const quotes: DesiredQuote[] = [];

    for (let level = 0; level < this.config.quoteLevels; level += 1) {
      const distanceBps = halfSpreadBps + level * this.config.levelSpacingBps;
      this.addQuote(quotes, {
        side: 'bid',
        level,
        rawPrice: reservationPrice * (1 - distanceBps / 10_000),
        bestOppositePrice: askPrice,
        tick,
        lot,
        inventoryRatio,
        minNotional,
        maxNotional,
      });
      this.addQuote(quotes, {
        side: 'ask',
        level,
        rawPrice: reservationPrice * (1 + distanceBps / 10_000),
        bestOppositePrice: bidPrice,
        tick,
        lot,
        inventoryRatio,
        minNotional,
        maxNotional,
      });
    }

    return {
      quotes,
      fairPrice,
      microPrice,
      volatilityBps,
      inventoryNotionalUsd,
      inventoryRatio,
      halfSpreadBps,
      reservationPrice,
      bookImbalance,
      bookImbalanceSkewBps,
      fundingSkewBps,
    };
  }

  private addQuote(
    quotes: DesiredQuote[],
    input: {
      side: OrderSide;
      level: number;
      rawPrice: number;
      bestOppositePrice: number;
      tick: Decimal;
      lot: Decimal;
      inventoryRatio: number;
      minNotional: number;
      maxNotional: number;
    },
  ): void {
    if (
      (input.side === 'bid' && input.inventoryRatio >= 1) ||
      (input.side === 'ask' && input.inventoryRatio <= -1)
    ) {
      return;
    }

    const rounding =
      input.side === 'bid' ? Decimal.ROUND_FLOOR : Decimal.ROUND_CEIL;
    let price = roundToStep(new Decimal(input.rawPrice), input.tick, rounding);
    const nonCrossingPrice =
      input.side === 'bid'
        ? new Decimal(input.bestOppositePrice).minus(input.tick)
        : new Decimal(input.bestOppositePrice).plus(input.tick);
    price =
      input.side === 'bid'
        ? Decimal.min(price, nonCrossingPrice)
        : Decimal.max(price, nonCrossingPrice);

    const sizeFactor = clamp(
      input.side === 'bid'
        ? 1 - input.inventoryRatio * 0.8
        : 1 + input.inventoryRatio * 0.8,
      0.1,
      1.8,
    );
    const requestedNotional = Math.min(
      this.config.orderNotionalUsd * sizeFactor,
      input.maxNotional,
    );
    let amount = roundToStep(
      new Decimal(requestedNotional).div(price),
      input.lot,
      Decimal.ROUND_FLOOR,
    );
    if (amount.lte(0)) return;

    const actualNotional = amount.mul(price);
    if (actualNotional.lt(input.minNotional)) {
      amount = roundToStep(
        new Decimal(input.minNotional).div(price),
        input.lot,
        Decimal.ROUND_CEIL,
      );
    }
    const finalNotional = amount.mul(price);
    if (finalNotional.gt(input.maxNotional)) return;

    quotes.push({
      key: `${input.side}-${input.level}`,
      level: input.level,
      side: input.side,
      price: formatToStep(price, input.tick),
      amount: formatToStep(amount, input.lot),
      notionalUsd: finalNotional.toNumber(),
    });
  }
}
