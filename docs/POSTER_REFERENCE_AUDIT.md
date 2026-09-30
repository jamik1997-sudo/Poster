# Poster reference audit

Read-only audit of the provided cafe account on 2026-10-01. No source data was changed.

## Sections inspected

- Statistics: sales, clients, employees, workshops, categories, products, ABC analysis, receipts, feedback, payments, taxes.
- Finance: transactions, cash flow, cash shifts, accounts, categories, P&L.
- Menu: products, recipes, semi-finished products, ingredients, food-cost control, product and ingredient categories, workshops.
- Inventory: balances, supplies, transfers, write-offs, movement report, stocktakes, suppliers, warehouses, packing.
- Marketing: clients, groups, loyalty programs, discount exclusions, promotions.
- Access: employees, user sessions, roles, registers, locations, integrations.
- Applications: application marketplace and connected extensions.
- Settings: company, subscription, order sources, delivery, security and receipt printing.

## Reusable product patterns

- Every large list has search, filters, configurable columns and export where relevant.
- Documents have lifecycle status, author, date, location/warehouse and totals.
- Products, ingredients, dishes and semi-finished products are separate views over related catalog entities.
- Reports support date ranges and operational dimensions such as employee, workshop, category, payment and location.
- Security settings require manager approval for sensitive POS actions.
- Receipt settings include automatic printing, address/contact/Wi-Fi fields, language and fiscal totals.

## Import compatibility

The Poster importer accepts CSV and XLSX exports with Russian column names. It detects common headings for name, category, type, stock quantity, cost, sale price, unit and barcode. Import is a two-step preview/commit flow, limited to 10 MB and 5,000 rows. The commit runs in one database transaction and records an audit entry.
