// Prevents an extra console window on Windows in release; harmless on macOS.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use inkboard_lib::agents::edit_guard;

fn main() {
    // Claude runs the app binary as its file-change hook (05 §2); that run never opens a window.
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_some_and(|flag| flag == edit_guard::FLAG) {
        std::process::exit(edit_guard::run(args.get(2).map(|root| root.as_os_str())));
    }
    inkboard_lib::run();
}
