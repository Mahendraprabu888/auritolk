use tauri::AppHandle;
#[cfg(desktop)]
use tauri::Manager;

/// Enforces OS-level Anti-Screen-Capture protection across ALL AuriTolk windows
/// (`main` and `floating-captions`):
/// - Windows: `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)`
/// - macOS: `NSWindow.sharingType = NSWindowSharingNone`
/// - Android: Handled natively via `FLAG_SECURE` in `MainActivitySecurity.kt`
pub fn set_anti_capture_all(app: &AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(desktop)]
    for window in app.webview_windows().values() {
        window
            .set_content_protected(enabled)
            .map_err(|e| format!("Failed to update content protection on {}: {e}", window.label()))?;
    }
    #[cfg(not(desktop))]
    let _ = (app, enabled);
    Ok(())
}

/// Keeps window titles neutral (`"AuriTolk"` / `"AuriTolk — Active"`) so OS window-title trackers
/// and snooping utilities cannot infer meeting topics or confidential titles.
pub fn set_neutral_window_title(app: &AppHandle, active: bool) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let title = if active {
            "AuriTolk — Active"
        } else {
            "AuriTolk"
        };
        if let Some(main_win) = app.get_webview_window("main") {
            main_win
                .set_title(title)
                .map_err(|e| format!("Failed to set window title: {e}"))?;
        }
    }
    #[cfg(not(desktop))]
    let _ = (app, active);
    Ok(())
}
