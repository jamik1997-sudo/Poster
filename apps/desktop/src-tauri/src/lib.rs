use std::io::Write;
use tauri_plugin_sql::{Migration, MigrationKind};
#[tauri::command]
fn escpos_print(device: String, data: Vec<u8>) -> Result<(), String> {
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .open(device)
        .map_err(|e| e.to_string())?;
    f.write_all(&data).map_err(|e| e.to_string())
}
#[tauri::command]
fn open_drawer(device: String) -> Result<(), String> {
    escpos_print(device, vec![27, 112, 0, 25, 250])
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations=vec![
        Migration{version:1,description:"offline_outbox",sql:"create table if not exists outbox(id text primary key,path text not null,organization_id text not null,payload text not null,created_at integer not null,attempts integer not null default 0,last_error text);create table if not exists cached_products(id text primary key,payload text not null,updated_at integer not null);create table if not exists app_settings(key text primary key,value text not null);",kind:MigrationKind::Up},
        Migration{version:2,description:"offline_indexes",sql:"create index if not exists outbox_created_at_idx on outbox(created_at);create index if not exists outbox_organization_idx on outbox(organization_id,created_at);",kind:MigrationKind::Up},
    ];
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                use tauri::Manager;
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:poster.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![escpos_print, open_drawer])
        .run(tauri::generate_context!())
        .expect("tauri error");
}
