# Deployment

## Frontend — Vercel
Root repository: monorepo. Web app is in apps/web.
Environment:
- NEXT_PUBLIC_API_URL
- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

## Backend — Render
Blueprint: render.yaml
Secrets:
- SUPABASE_SERVICE_KEY (server only)
- CORS_ORIGINS

## Database — Supabase
Project: Poster POS
Ref: dfqyxseadsyioyefokhv
Region: ap-south-1

Never expose SUPABASE_SERVICE_KEY to browser, Vercel NEXT_PUBLIC variables, desktop bundle, or Git.

## Cashier checkout and shift reconciliation rollout

Deploy in this order: apply `supabase/migrations/20261211172000_pos_checkout_shift_close.sql` to staging, start the new backend, then publish the new cashier UI. Repeat that order for production only after staging acceptance and approval. Before rolling out, settle the existing offline outboxes on all terminals. Legacy UUID outbox entries are still processed by the old backend path; new entries use `posv2_` and require the new backend. Do not downgrade the backend while terminals can have new-format outbox entries. The migration is additive; keep the receipt key table, including during a frontend rollback, so a delayed replay cannot duplicate a receipt.

Cash reconciliation uses the opening float, cash portions of paid receipts, and posted cash adjustments linked to that shift. Same-shift refunds cancel the original receipt's cash portion. For a cash refund against an already closed shift, record the day-of-refund payout as an expense of the current shift; historical close totals do not change. Older closed shifts have no expected-cash snapshot. Before closing, reconcile cash and synchronize **every** cashier terminal assigned to the shift. The app blocks close for receipts in the local queue; it cannot see another device's queue while that device is disconnected.

Verify the migration on an isolated database with `apps/api/tests/pos_checkout_shift_rollback.sql`. Also simulate a committed sale whose response is lost; retry after reload and confirm the same receipt number and one stock deduction. Verify the cash split, an adjustment, entered actual cash and the discrepancy shown after closing.
