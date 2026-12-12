#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};
use tauri::{AppHandle, Emitter};

pub fn toggle_floating_captions_window(app: &AppHandle, show: Option<bool>) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let win = app
            .get_webview_window("floating-captions")
            .ok_or_else(|| "Floating captions window not found".to_string())?;
        let currently_visible = win.is_visible().unwrap_or(false);
        let next_visible = show.unwrap_or(!currently_visible);

        if next_visible {
            let _ = win.set_content_protected(true);
            win.show().map_err(|e| e.to_string())?;
        } else {
            win.hide().map_err(|e| e.to_string())?;
        }
        Ok(next_visible)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, show);
        Ok(false)
    }
}

pub fn show_main_and_route(app: &AppHandle, quick_action: &str) {
    #[cfg(desktop)]
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    let _ = app.emit("auritolk://quick-action", quick_action);
}

/// Builds the always-ready macOS Menu Bar / Windows System Tray mini-widget.
#[cfg(desktop)]
pub fn setup_desktop_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, "open", "Open AuriTolk", true, None::<&str>)?;
    let meeting_item = MenuItem::with_id(
        app,
        "start_meeting",
        "Start Live Meeting (Cmd/Ctrl+Shift+M)",
        true,
        None::<&str>,
    )?;
    let interpreter_item = MenuItem::with_id(
        app,
        "start_interpreter",
        "Open Voice-to-Voice Interpreter",
        true,
        None::<&str>,
    )?;
    let floating_item = MenuItem::with_id(
        app,
        "toggle_floating",
        "Toggle Floating Subtitles Bar",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit AuriTolk", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &meeting_item,
            &interpreter_item,
            &floating_item,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("auritolk-tray")
        .menu(&menu)
        .tooltip("AuriTolk — 100% Offline Voice & Meeting Assistant")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_and_route(app, "open"),
            "start_meeting" => show_main_and_route(app, "meeting"),
            "start_interpreter" => show_main_and_route(app, "interpreter"),
            "toggle_floating" => {
                let _ = toggle_floating_captions_window(app, None);
            }
            "quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
