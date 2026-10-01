# Poster Touch POS for Windows

Desktop-оболочка реализована на Tauri 2.

Требования:
- полноэкранный touch UI
- автозапуск Windows
- SQLite offline storage и идемпотентная синхронизация
- barcode scanner
- ESC/POS 58/80mm
- kitchen printer
- cash drawer
- NSIS-установщик Windows

Сборка: `npm run build --workspace=@poster/web` с `DESKTOP_BUILD=1`, затем
`npm run tauri --workspace=@poster/desktop -- build`.
