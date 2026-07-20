# Operations Runbook

## Before every live run

1. Verify `PACIFICA_ENV` and the account address.
2. Use a dedicated, funded subaccount.
3. Confirm the selected signing mode and credential. Prefer a bound Agent
   Wallet; for direct mode, verify the account is dedicated and low balance.
4. Check Pacifica market status, tick size, lot size, minimum notional, current
   fees, funding, and rate limits.
5. Run `pnpm once` with `DRY_RUN=true`.
6. Run tests and confirm `/health` becomes healthy.
7. Review position, open-order, daily-loss, margin, and oracle limits.
8. Preserve `.state/orders.json`.

## Normal shutdown

Send `SIGTERM` or press `Ctrl+C`. The bot stops producing quotes, refreshes its
open-order snapshot, cancels orders present in its registry, closes the
WebSocket, and stops the monitoring server.

## WebSocket disconnect

The risk engine suspends quoting immediately. The client reconnects with
exponential backoff and full jitter, resubscribes, and resumes only after a
fresh book passes all risk checks.

## Stale market data

Check:

- `/health` and `pacifica_book_age_milliseconds`
- Pacifica WebSocket availability
- host time synchronization
- outbound network and DNS
- `PF-API-KEY` status if configured

The bot cancels owned orders on the first stale-data halt.

## Order or signature errors

Check:

- the selected signing private key is a base58-encoded 64-byte Solana keypair
- in Agent mode, its public key is bound to `PACIFICA_ACCOUNT`
- in direct mode, its public key equals `PACIFICA_ACCOUNT` and
  `ALLOW_DIRECT_WALLET_SIGNING=true`
- server clock is synchronized
- `SIGNATURE_EXPIRY_WINDOW_MS` is not too small for observed latency
- payload tick size, lot size, notional, and `ALO` constraints
- Pacifica API changelog and current operation-type names

Never print or paste the private key into logs or issues.

## Emergency cancel

With the same `.env` and `.state` volume:

```bash
DRY_RUN=false pnpm start -- --cancel-only
```

This only cancels orders recorded by this bot. If the state file is missing or
corrupt, inspect and cancel orders through Pacifica's UI or official API. Do not
assume all account orders belong to this strategy.

## Position beyond limit

The bot stops the inventory-increasing side before the hard limit and suspends
all quoting after the limit is exceeded. It does not automatically cross the
spread to liquidate a position. Automatic taker liquidation can amplify losses
in volatile markets and therefore requires a separately designed hedging or
unwind policy.

Use Pacifica's UI to reduce the position, then investigate fills and parameters
before restarting.

## Mainnet promotion

Only promote the exact configuration and artifact already exercised on
testnet. Start with the minimum notional and one quote level. Mainnet needs both
`ALLOW_MAINNET=true` and `LIVE_TRADING_CONFIRM=I_UNDERSTAND`.
