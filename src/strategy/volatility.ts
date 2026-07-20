export class EwmaVolatility {
  private lastPrice?: number;
  private lastTimestamp?: number;
  private variance = 0;

  constructor(private readonly halfLifeMs: number) {}

  observe(price: number, timestamp = Date.now()): number {
    if (
      !Number.isFinite(price) ||
      price <= 0 ||
      this.lastPrice === undefined ||
      this.lastTimestamp === undefined
    ) {
      this.lastPrice = price;
      this.lastTimestamp = timestamp;
      return this.volatilityBps();
    }

    const elapsed = Math.max(timestamp - this.lastTimestamp, 1);
    const alpha = 1 - Math.exp((-Math.LN2 * elapsed) / this.halfLifeMs);
    const logReturn = Math.log(price / this.lastPrice);
    this.variance = (1 - alpha) * this.variance + alpha * logReturn ** 2;
    this.lastPrice = price;
    this.lastTimestamp = timestamp;
    return this.volatilityBps();
  }

  volatilityBps(): number {
    return Math.sqrt(Math.max(this.variance, 0)) * 10_000;
  }
}
