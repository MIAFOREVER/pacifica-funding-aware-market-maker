# Operations Runbook

## Before live mode

1. Use a dedicated subaccount and Agent Wallet.
2. Run `pnpm check`.
3. Run testnet with `DRY_RUN=true`, then the smallest supported live notional.
4. Confirm maker/taker fees from the account API.
5. Keep `.state/` on persistent storage with restricted permissions.

## Normal shutdown

Send `SIGINT` or `SIGTERM`. The bot stops quoting and cancels registered orders. It does not market-close inventory because that could create uncontrolled slippage.

## Recovery

- If the process stopped normally, inspect positions and restart with `DRY_RUN=true` first.
- If tracked orders remain, run `DRY_RUN=false pnpm start -- --cancel-only`.
- If `.state/orders.json` is lost, inspect and cancel orders through Pacifica; the bot intentionally will not cancel unknown orders.
- If risk limits trigger, resolve the position or account condition before restarting. Do not raise limits merely to silence the halt.

## Alerts

Alert on disconnected/stale health, repeated order failures, daily-loss halt, oracle deviation, position utilization above 80%, and sustained funding skew at its configured cap.
