# Architecture

## Boundaries

The bot is split into four independent decision layers:

1. `pacifica/` normalizes REST, WebSocket, and Ed25519 signing.
2. `strategy/` computes fair value, volatility, inventory skew, and desired
   quotes without performing I/O.
3. `risk/` can veto all quoting independently of the strategy.
4. `execution/` compares desired quotes with bot-owned live orders and sends
   cancel/create batches.

`bot.ts` owns the event loop and state reconciliation. `ops/monitoring.ts`
exports health and metrics without affecting trading decisions.

## Data consistency

- WebSocket order books are the low-latency source.
- REST seeds the initial book before the WebSocket opens; the bot waits for a
  newer WebSocket book before its first quote cycle.
- Account, position, and order REST snapshots run periodically and after order
  updates.
- WebSocket account events reduce the stale interval between REST snapshots.
- Quoting is suspended when the WebSocket disconnects or the book is stale.

## Fair value and spread

Top-of-book microprice incorporates displayed imbalance. An optional oracle
weight anchors it to Pacifica's oracle. The risk engine independently rejects
large book/oracle divergence.

The EWMA tracker observes fair-price log returns. Its half-life controls how
quickly temporary volatility widens the quote.

## Inventory behavior

Inventory is signed positive for a long (`bid`) position and negative for a
short (`ask`) position. The ratio is:

```text
inventory notional / maximum position notional
```

The ratio moves the reservation price and changes each side's order size. Once
the absolute ratio reaches 1, quotes that increase the position are omitted.

## Order ownership

Every create operation gets a UUID client order ID. Successful creates are
written atomically to `.state/orders.json`. Only orders whose client ID appears
in that registry are managed or cancelled.

The acknowledgement grace period prevents an order from being forgotten when a
successful create is not yet visible in the next REST snapshot. After the grace
period, absent orders are pruned.

The UTC-day equity baseline is persisted separately in `.state/risk.json`.
Restarting the process therefore does not reset the configured daily-loss
limit.

## Reconciliation

For each side and level:

- retain an order if its price drift is below the threshold and its amount is
  unchanged;
- cancel stale, displaced, or no-longer-desired orders;
- create missing targets only after cancellation results are known.

Cancels and creates use separate Pacifica batches. This avoids adding a
replacement when the corresponding cancel failed.

## Failure model

- Risk veto: suspend creates and attempt to cancel bot-owned orders once.
- WebSocket disconnect: risk veto until reconnection and fresh data.
- REST reads retry transient network, `429`, and `5xx` failures. Trading POSTs
  are never automatically retried because their server-side outcome may be
  unknown.
- Consecutive-error limit: emergency cancel, graceful shutdown, non-zero exit.
- Process signal: graceful cancel and shutdown.
- Hard process failure: persistent order registry supports `--cancel-only` on
  restart.
