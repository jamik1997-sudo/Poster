# Архитектура Poster POS Next

## Клиенты
1. Web Admin — управление бизнесом, отчеты, склад, сотрудники.
2. Touch POS — кассовый интерфейс с крупными touch targets.
3. Windows Desktop — Tauri shell для POS, оборудования и offline storage.
4. PWA — мобильное управление и складские операции.

## Основные домены
- Organization / Location
- Users / Roles / Permissions
- Catalog / Products / Modifiers
- Recipes / Ingredients / Production
- Inventory / Warehouses / Stock movements
- POS / Shifts / Orders / Receipts / Payments / Refunds
- Customers / Loyalty
- Finance
- Reporting
- Audit

## Offline-first POS
Касса должна продолжать работу без сети. Локально сохраняются незавершенные заказы, проведенные чеки и очередь синхронизации. После восстановления соединения операции синхронизируются идемпотентно.

## База
PostgreSQL. Конкретный провайдер не зашивается в UI. Supabase будет подключен отдельным адаптером позже.

## Безопасность
RBAC, аудит критичных действий, разделение торговых точек, серверная проверка прав, отсутствие секретных ключей в клиенте.
