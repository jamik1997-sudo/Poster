# Poster POS Next

Новая POS/ERP-система для магазинов и кафе.

## Цель
Единая система:
- Web Admin
- Touch POS для сенсорных Windows-моноблоков
- Windows EXE
- PWA
- offline-first касса
- русский и узбекский интерфейс
- отдельная PostgreSQL/Supabase база

## Модули
- Dashboard
- POS / смены / чеки / возвраты
- Товары, категории, модификаторы
- Меню, ингредиенты, техкарты
- Склады, поставки, перемещения, списания
- Производство
- Инвентаризации
- Клиенты и лояльность
- Сотрудники, роли и права
- Финансы
- Отчеты
- Настройки
- Аудит действий

## Архитектура
Monorepo:
- apps/web — Next.js Web Admin + PWA
- apps/api — FastAPI backend
- apps/desktop — Tauri Windows POS
- packages/core — бизнес-логика и типы
- packages/db — схема БД и слой данных
- packages/ui — общие UI-компоненты
- docs — спецификации

Backend: FastAPI / Render. Database/Auth/Storage: Supabase. Web: Vercel.
