# Architecture

```text
Pacifica book/prices/account streams
  -> fair-value and funding signals
  -> inventory-aware quote engine
  -> independent risk engine
  -> bot-owned order reconciliation
  -> signed Pacifica batch API
```

The quote engine uses weighted depth from up to ten levels. Deeper levels receive less weight. Book pressure adjusts fair value only within a configured cap; the oracle remains an independent anchor.

Positive funding lowers reservation price because shorts receive positive funding. Negative funding raises it. The funding signal is projected over `FUNDING_HORIZON_HOURS`, scaled, and capped by `MAX_FUNDING_SKEW_BPS`.

Risk evaluation is independent of the strategy. It rejects stale or crossed books, excessive position/open-order notional, large book-oracle divergence, insufficient margin buffer, daily equity loss, and repeated API errors.

The execution layer only cancels orders whose client IDs are stored in `.state/orders.json`. Repricing cancels stale owned orders before creating new `ALO` orders. Batch actions are limited to ten, matching Pacifica's API limit.
