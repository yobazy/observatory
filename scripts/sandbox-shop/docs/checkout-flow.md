# Checkout flow

How a cart becomes an order. The shipping call is the step that fails today.

```mermaid
flowchart LR
  Cart[Cart page] -->|GET /api/shipping| Rates{Rates up?}
  Rates -->|yes| Summary[Summary with total]
  Rates -->|no, 500| Dash[Total shows a dash]
  Summary --> Pay[Payment intent]
  Pay --> Done((Order placed))
```

## Notes

- Free shipping over $100 (`FREE_OVER` in `src/lib/shipping.ts`).
- Totals are in cents so rounding never drifts.
