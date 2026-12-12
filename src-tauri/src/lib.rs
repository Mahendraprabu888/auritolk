pub mod ai;
pub mod audio;
pub mod bridge;
pub mod export;
pub mod privacy;
pub mod tray;
pub mod tts;
pub mod vault;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::ai::{inspect_native_ai_status, NativeAiStatus};
use crate::audio::{inspect_audio_capabilities, AudioCapabilitiesSummary};
use crate::bridge::{BridgeMode, HostBridgeInfo, LanBridgeManager};
use crate::export::atomic_write_export;
use crate::privacy::{set_anti_capture_all, set_neutral_window_title};
#[cfg(desktop)]
use crate::tray::{setup_desktop_tray, show_main_and_route};
use crate::tray::toggle_floating_captions_window;
use crate::tts::{speak_native_offline, NativeAntiEchoGate};
use crate::vault::{NativeStorageBreakdown, NativeVault, NativeWipeReport};

pub struct AppState {
    pub vault: Arc<NativeVault>,
    pub anti_echo_gate: NativeAntiEchoGate,
    pub bridge: LanBridgeManager,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FloatingCaptionPayload {
    pub speaker: String,
    pub detected_language: String,
    pub original_text: String,
    pub translated_text: String,
}

#[tauri::command]
fn vault_save_meeting(state: State<'_, AppState>, id: String, json: String) -> Result<(), String> {
    state
        .vault
        .save_meeting_json(&id, &json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_list_meetings(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.vault.list_meetings_json().map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_get_meeting(state: State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    state
        .vault
        .read_meeting_json(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_delete_meeting(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.vault.delete_meeting(&id).map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_load_settings(state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.vault.load_settings_json().map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_save_settings(state: State<'_, AppState>, json: String) -> Result<(), String> {
    state
        .vault
        .save_settings_json(&json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_inspect_storage(state: State<'_, AppState>) -> Result<NativeStorageBreakdown, String> {
    state.vault.inspect_storage().map_err(|e| e.to_string())
}

#[tauri::command]
fn vault_wipe_everything(state: State<'_, AppState>) -> Result<NativeWipeReport, String> {
    state.vault.wipe_everything().map_err(|e| e.to_string())
}

#[tauri::command]
fn privacy_set_anti_capture(app: AppHandle, enabled: bool) -> Result<(), String> {
    set_anti_capture_all(&app, enabled)
}

#[tauri::command]
fn privacy_set_neutral_title(app: AppHandle, active: bool) -> Result<(), String> {
    set_neutral_window_title(&app, active)
}

#[tauri::command]
fn audio_inspect_capabilities() -> AudioCapabilitiesSummary {
    inspect_audio_capabilities()
}

#[tauri::command]
fn ai_inspect_status(state: State<'_, AppState>) -> NativeAiStatus {
    inspect_native_ai_status(&state.vault.models_dir())
}

#[tauri::command]
async fn tts_speak_offline(
    state: State<'_, AppState>,
    text: String,
    rate: f32,
) -> Result<(), String> {
    let gate = state.anti_echo_gate.clone();
    tokio::task::spawn_blocking(move || speak_native_offline(&text, rate, gate))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn export_write_atomic(target_path: String, bytes: Vec<u8>) -> Result<(), String> {
    atomic_write_export(&PathBuf::from(target_path), &bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn widget_toggle_floating_captions(app: AppHandle, show: Option<bool>) -> Result<bool, String> {
    toggle_floating_captions_window(&app, show)
}

#[tauri::command]
fn widget_push_floating_caption(
    app: AppHandle,
    payload: Option<FloatingCaptionPayload>,
) -> Result<(), String> {
    app.emit("auritolk://floating-caption", payload)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn bridge_start_host(
    state: State<'_, AppState>,
    mode: BridgeMode,
) -> Result<HostBridgeInfo, String> {
    state
        .bridge
        .start_host(mode, 60_000)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn bridge_approve_peer(
    state: State<'_, AppState>,
    approve: bool,
) -> Result<HostBridgeInfo, String> {
    state
        .bridge
        .approve_pending_peer(approve)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn bridge_stop_host(state: State<'_, AppState>) {
    state.bridge.stop_host();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        show_main_and_route(app, "meeting");
                    }
                })
                .build(),
        );

    builder
        .setup(|app| {
            let app_data = app
                .path()
                .app_local_data_dir()
                .or_else(|_| app.path().app_data_dir())
                .map_err(|e| format!("Failed to resolve OS AppData vault path: {e}"))?;
            #[cfg(mobile)]
            let vault_root = app_data.join("auritolk_vault");
            #[cfg(not(mobile))]
            let vault_root = app_data;
            let vault = Arc::new(
                NativeVault::new(vault_root, cfg!(desktop))
                    .map_err(|e| format!("Failed to initialize encrypted vault: {e}"))?,
            );

            app.manage(AppState {
                vault,
                anti_echo_gate: NativeAntiEchoGate::new(),
                bridge: LanBridgeManager::new(),
            });

            // Enforce Anti-Capture Shield on startup across main & floating windows
            let _ = set_anti_capture_all(app.handle(), true);

            #[cfg(desktop)]
            {
                // Register Desktop Menu Bar / System Tray mini-widget
                setup_desktop_tray(app.handle())?;

                // Register global desktop quick-start hotkey: Cmd+Shift+M (macOS) / Ctrl+Shift+M (Win/Linux)
                #[cfg(target_os = "macos")]
                let shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyM);
                #[cfg(not(target_os = "macos"))]
                let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
                let _ = app.global_shortcut().register(shortcut);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_save_meeting,
            vault_list_meetings,
            vault_get_meeting,
            vault_delete_meeting,
            vault_load_settings,
            vault_save_settings,
            vault_inspect_storage,
            vault_wipe_everything,
            privacy_set_anti_capture,
            privacy_set_neutral_title,
            audio_inspect_capabilities,
            ai_inspect_status,
            tts_speak_offline,
            export_write_atomic,
            widget_toggle_floating_captions,
            widget_push_floating_caption,
            bridge_start_host,
            bridge_approve_peer,
            bridge_stop_host,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AuriTolk");
}
