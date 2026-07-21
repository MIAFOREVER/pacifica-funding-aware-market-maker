# Pacifica Funding-Aware Market Maker

A safety-first, single-venue market-making bot for [Pacifica](https://pacifica.fi). It combines multi-level order-book imbalance, oracle anchoring, short-horizon volatility, expected funding, and inventory control to produce passive `ALO` quote ladders.

> This software can place real leveraged perpetual orders. It defaults to Pacifica testnet with `DRY_RUN=true`. There is no guarantee of profitability.

## Strategy

The bot starts with top-of-book microprice, blends it with the Pacifica oracle, and then applies a bounded multi-level book-imbalance adjustment. Its reservation price is shifted by both current inventory and expected funding:

```text
anchor = microprice × (1 - oracle_weight) + oracle × oracle_weight
fair = anchor × (1 + book_imbalance_skew)
reservation = fair × (1 - inventory_skew - funding_skew)
```

Positive funding pays shorts, so it lowers the reservation price and makes asks more competitive. Negative funding does the opposite. Funding skew is capped and never overrides the hard position limit.

Quote width includes the configured base spread, observed EWMA volatility, and positive maker fees. Orders are tick/lot aligned, `ALO`, multi-level, and size-skewed to reduce inventory.

## Included

- Pacifica REST and WebSocket clients
- Agent Wallet and explicitly protected direct signing
- Multi-level weighted book imbalance
- Oracle-anchored microprice
- Funding-aware reservation price
- EWMA volatility and inventory-aware quote widths/sizes
- Persistent bot-owned order registry
- Position, open-order, daily-loss, margin, oracle, stale-data, and error limits
- Graceful shutdown cancellation, health endpoint, and Prometheus metrics
- Unit tests, Docker packaging, and CI

## Quick start

Requirements: Node.js 22+ and pnpm 10+.

```bash
git clone https://github.com/MIAFOREVER/pacifica-funding-aware-market-maker.git
cd pacifica-funding-aware-market-maker
pnpm install
cp .env.example .env
pnpm once
```

`pnpm once` reads one testnet cycle, prints the desired quotes, and exits without submitting orders. Continuous dry-run mode:

```bash
pnpm start
```

## Important parameters

| Variable                    | Default | Purpose                                |
| --------------------------- | ------: | -------------------------------------- |
| `SYMBOL`                    |   `BTC` | Perpetual market to quote              |
| `BASE_HALF_SPREAD_BPS`      |     `8` | Minimum half-spread                    |
| `FUNDING_HORIZON_HOURS`     |     `4` | Horizon used to value expected funding |
| `FUNDING_SKEW_MULTIPLIER`   |  `0.75` | Strength of the funding tilt           |
| `MAX_FUNDING_SKEW_BPS`      |    `20` | Hard cap on funding tilt               |
| `BOOK_IMBALANCE_LEVELS`     |     `5` | Depth levels used in imbalance         |
| `BOOK_IMBALANCE_SKEW_BPS`   |     `4` | Maximum book-pressure adjustment       |
| `MAX_POSITION_NOTIONAL_USD` |   `250` | Hard absolute inventory limit          |
| `MAX_DAILY_LOSS_USD`        |    `50` | UTC-day equity loss limit              |

See [`.env.example`](./.env.example) for every setting.

## Live trading

Use a dedicated Pacifica subaccount and a bound Agent Wallet:

```dotenv
PACIFICA_ENV=testnet
DRY_RUN=false
PACIFICA_ACCOUNT=YOUR_ACCOUNT
PACIFICA_SIGNING_MODE=agent
PACIFICA_AGENT_PRIVATE_KEY=YOUR_BOUND_AGENT_PRIVATE_KEY
```

Mainnet additionally requires:

```dotenv
PACIFICA_ENV=mainnet
ALLOW_MAINNET=true
LIVE_TRADING_CONFIRM=I_UNDERSTAND
```

Start at the smallest supported notional. Preserve `.state/orders.json` and `.state/risk.json` across restarts. Apply to Pacifica's market-maker program before assuming zero maker fees or rewards.

## Commands

```bash
pnpm once
pnpm start
DRY_RUN=false pnpm start -- --cancel-only
pnpm check
```

Health and metrics default to `http://localhost:9090/health` and `/metrics`.

## Limitations

This is not latency arbitrage. It does not know exact queue position, cannot guarantee fills on both sides, and can accumulate inventory during one-way markets. Funding estimates change during the hour. Backtest with captured production-quality book and fill data before allocating capital.

See [architecture](./docs/ARCHITECTURE.md) and the [runbook](./docs/RUNBOOK.md).

## License

MIT
