# Pacifica Market Maker

An inventory-aware, safety-first market-making bot for
[Pacifica](https://pacifica.fi). It consumes Pacifica's live order book and
oracle streams, builds two-sided `ALO` (add-liquidity-only) quotes, and
reconciles them through Pacifica's signed batch order API.

> **Important:** This software can place real leveraged perpetual orders.
> Defaults are deliberately `testnet` and `DRY_RUN=true`. Review the strategy,
> limits, and Pacifica's current API documentation before enabling live
> trading. There is no guarantee of profitability.

## What is included

- Pacifica REST and WebSocket clients
- Canonical Ed25519 Agent Wallet request signing
- Microprice plus oracle-anchored fair value
- EWMA short-horizon volatility spread adjustment
- Inventory-skewed prices and asymmetric quote sizes
- Multi-level, tick/lot-aligned `ALO` quotes
- Position, open-order, equity, daily-loss, margin, oracle, stale-data, and
  consecutive-error limits
- Persistent ownership registry so the bot only cancels its own orders
- WebSocket reconnection and Pacifica application-level ping/pong
- Graceful shutdown cancellation
- Structured logs plus `/health` and Prometheus `/metrics`
- Unit tests, Docker packaging, and GitHub Actions CI

## Architecture

```mermaid
flowchart LR
    WS["Pacifica WebSocket<br/>book, prices, account"] --> BOT["Bot state"]
    REST["Pacifica REST<br/>market/account snapshots"] --> BOT
    BOT --> FAIR["Microprice + oracle<br/>EWMA volatility"]
    FAIR --> QUOTES["Inventory-aware<br/>ALO quote ladder"]
    QUOTES --> RISK["Independent risk checks"]
    RISK --> OMS["Order reconciliation<br/>owned orders only"]
    OMS --> SIGN["Agent Wallet signer"]
    SIGN --> BATCH["Pacifica batch API"]
    BATCH --> REST
```

The signing payload follows Pacifica's canonical format:

```text
sortKeys({
  timestamp,
  expiry_window,
  type,
  data: operationPayload
})
```

The compact JSON bytes are signed with the bound Agent Wallet's Ed25519 private
key. The original account public key remains the request's `account`.

## Strategy

The base fair value is the top-of-book microprice:

```text
microprice =
  (bestAsk × bidSize + bestBid × askSize)
  / (bidSize + askSize)
```

It is blended with Pacifica's oracle price using `ORACLE_WEIGHT`. The quote
half-spread is:

```text
base spread
+ EWMA volatility × volatility multiplier
+ positive maker fee
```

A long inventory lowers the reservation price, reduces bid size, and increases
ask size. A short inventory does the opposite. At the configured hard position
limit, the bot stops quoting the inventory-increasing side.

This is a transparent baseline strategy, not an HFT latency-arbitrage system.
Production operators should calibrate parameters from their own fill, fee,
funding, adverse-selection, and latency data.

## Requirements

- Node.js 22+
- pnpm 10+
- A Pacifica account; use a dedicated subaccount for isolation
- A Pacifica Agent Wallet bound to that account for live mode

Pacifica distinguishes two credentials:

- **Agent Wallet:** signs trading operations. Live mode requires its private key.
- **API Config Key:** optional `PF-API-KEY` header for rate-limit attribution.
  It does not replace the Agent Wallet.

Never use the original Solana wallet private key in this bot.

## Quick start

```bash
git clone https://github.com/MIAFOREVER/pacifica-market-maker.git
cd pacifica-market-maker
pnpm install
cp .env.example .env
pnpm once
```

`pnpm once` connects to Pacifica testnet, reads one quote cycle, prints the
orders it would place, and exits without submitting anything.

For a continuous dry run:

```bash
pnpm start
```

Health and metrics are available at:

```text
http://localhost:9090/health
http://localhost:9090/metrics
```

## Testnet live setup

1. Create or choose a dedicated Pacifica subaccount and fund it with test
   collateral.
2. In Pacifica's API Keys page, generate and bind an Agent Wallet for that
   account. Store the generated private key securely.
3. Set the following in `.env`:

```dotenv
PACIFICA_ENV=testnet
DRY_RUN=false
PACIFICA_ACCOUNT=YOUR_ACCOUNT_PUBLIC_KEY
PACIFICA_AGENT_PRIVATE_KEY=YOUR_BOUND_AGENT_WALLET_PRIVATE_KEY
```

4. Keep conservative limits and start with `pnpm once`. In live mode, `--once`
   places one quote plan and then cancels the bot-owned orders during shutdown.
5. Run continuously only after inspecting the logs:

```bash
pnpm start
```

The bot persists its client order IDs in `.state/orders.json` and its UTC-day
equity baseline in `.state/risk.json`, both with mode `0600`. Keep these files
across restarts so order ownership and the daily-loss limit cannot be reset
accidentally.

## Mainnet interlock

Mainnet live mode is rejected unless all three values are present:

```dotenv
PACIFICA_ENV=mainnet
DRY_RUN=false
ALLOW_MAINNET=true
LIVE_TRADING_CONFIRM=I_UNDERSTAND
```

Credentials and adequate risk limits are still required. Start with a dedicated
subaccount and the smallest permitted order notional.

## Important configuration

| Variable                      | Default | Purpose                                  |
| ----------------------------- | ------: | ---------------------------------------- |
| `ORDER_NOTIONAL_USD`          |    `25` | Target notional per quote level          |
| `QUOTE_LEVELS`                |     `2` | Levels per side, maximum 5               |
| `BASE_HALF_SPREAD_BPS`        |     `8` | Minimum distance from fair value         |
| `LEVEL_SPACING_BPS`           |     `6` | Additional distance for each level       |
| `INVENTORY_SKEW_BPS_AT_LIMIT` |    `25` | Reservation-price skew at the hard limit |
| `MAX_POSITION_NOTIONAL_USD`   |   `250` | Absolute signed inventory limit          |
| `MAX_OPEN_ORDER_NOTIONAL_USD` |   `250` | Total outstanding-order limit            |
| `MAX_DAILY_LOSS_USD`          |    `50` | UTC-day equity-loss limit                |
| `MIN_MARGIN_BUFFER_RATIO`     |   `1.5` | Minimum equity / cross-MMR ratio         |
| `MAX_ORACLE_DEVIATION_BPS`    |    `75` | Maximum book/oracle divergence           |
| `MARKET_DATA_STALE_MS`        |  `3000` | Maximum accepted order-book age          |
| `REPRICE_THRESHOLD_BPS`       |     `2` | Minimum drift before cancel/recreate     |

See [`.env.example`](./.env.example) for the complete configuration.

## Emergency operations

`Ctrl+C` and `SIGTERM` stop quoting and cancel orders recorded as bot-owned.

To cancel only the orders in the persistent registry:

```bash
DRY_RUN=false pnpm start -- --cancel-only
```

If the registry was lost, the bot intentionally will not cancel unknown orders.
Use Pacifica's UI or official API to inspect and cancel them. This avoids
silently deleting manual or unrelated strategy orders on the same account.

See [the runbook](./docs/RUNBOOK.md) for recovery procedures.

## Development

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm format:check
pnpm build
```

## Docker

```bash
docker compose up --build
```

The container reads `.env`, stores the order registry in `./.state`, and exposes
the monitoring endpoint on port 9090.

## Pacifica references

- [API overview](https://docs.pacifica.fi/api-documentation/api)
- [API Agent Keys](https://docs.pacifica.fi/api-documentation/api/signing/api-agent-keys)
- [Create limit order](https://docs.pacifica.fi/api-documentation/api/rest-api/orders/create-limit-order)
- [Batch orders](https://docs.pacifica.fi/api-documentation/api/rest-api/orders/batch-orders)
- [Order book WebSocket](https://docs.pacifica.fi/api-documentation/api/websocket/subscriptions/orderbook)
- [Market information](https://docs.pacifica.fi/api-documentation/api/rest-api/markets/get-market-info)

Pacifica's API can change. Confirm operation types, fields, endpoints, tick/lot
rules, rate limits, and fees against the latest official documentation before
running live.

## License

MIT
