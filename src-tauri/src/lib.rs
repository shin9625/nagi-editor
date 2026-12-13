mod buffer;
mod commands;
mod diff;
mod encoding;
mod fs_tree;
mod grep;
mod hex;
mod outline;

use buffer::BufferManager;
use commands::LaunchArgs;
use std::path::Path;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // コマンドライン引数から開くべきファイルパスを収集
    let launch_files: Vec<String> = std::env::args()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter(|arg| {
            let p = Path::new(arg);
            p.exists() && p.is_file()
        })
        .collect();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(BufferManager::default())
        .manage(LaunchArgs(launch_files))
        .invoke_handler(tauri::generate_handler![
            commands::open_file,
            commands::create_empty_buffer,
            commands::close_buffer,
            commands::get_lines,
            commands::update_line,
            commands::sync_content,
            commands::save_file,
            commands::search_in_buffer,
            commands::grep_folder,
            commands::grep_replace_folder,
            commands::grep_replace_preview,
            commands::get_outline,
            commands::diff_texts,
            commands::diff_against_disk,
            commands::diff_two_files,
            commands::poll_tail_update,
            commands::list_directory,
            commands::list_workspace_files,
            commands::read_json_file,
            commands::write_json_file,
            commands::get_file_hex_dump,
            commands::get_text_hex_dump,
            commands::get_launch_args,
            commands::get_file_stamp,
            commands::reveal_in_explorer,
        ])
        .run(tauri::generate_context!())
        .expect("Nagi Editor の起動中にエラーが発生しました");
}
