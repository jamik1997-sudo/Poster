use std::io::Write;
#[tauri::command]
fn escpos_print(device:String,data:Vec<u8>)->Result<(),String>{let mut f=std::fs::OpenOptions::new().write(true).open(device).map_err(|e|e.to_string())?;f.write_all(&data).map_err(|e|e.to_string())}
#[tauri::command]
fn open_drawer(device:String)->Result<(),String>{escpos_print(device,vec![27,112,0,25,250])}
#[cfg_attr(mobile,tauri::mobile_entry_point)]pub fn run(){tauri::Builder::default().invoke_handler(tauri::generate_handler![escpos_print,open_drawer]).run(tauri::generate_context!()).expect("tauri error");}