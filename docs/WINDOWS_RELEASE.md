# Windows release

The normal `Windows Desktop` workflow produces an NSIS installer artifact for testing.

Automatic updates are compiled into the desktop application but stay inactive until a signed updater endpoint is configured. Production releases must configure these GitHub secrets:

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
- `TAURI_UPDATER_PUBLIC_KEY`

The public key and endpoint must then be supplied through Tauri `plugins.updater` configuration during the release build. Never commit the private key. Every update artifact must be signed with the same key, and rotation requires shipping a trusted application update first.

Before publishing:

1. Build the web export with the production API and Supabase publishable key.
2. Build the NSIS installer on `windows-latest`.
3. Install on a clean Windows user profile.
4. Complete an offline sale, restart the app, reconnect, and verify one server receipt only.
5. Verify 58 mm and 80 mm printing, scanner input, cash drawer, install/uninstall, and update rollback.
