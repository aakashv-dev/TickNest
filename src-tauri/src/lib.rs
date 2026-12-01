use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};
#[cfg(target_os = "windows")]
use winreg::enums::HKEY_CURRENT_USER;
#[cfg(target_os = "windows")]
use winreg::RegKey;
#[cfg(target_os = "windows")]
use windows::ApplicationModel::{Package, StartupTask, StartupTaskState};

const STARTUP_MENU_ID: &str = "launch-at-startup";
const STARTUP_REG_VALUE_NAME: &str = "TickNest";
#[cfg(target_os = "windows")]
const APP_PREFS_REG_PATH: &str = "Software\\TickNest";
#[cfg(target_os = "windows")]
const APP_PREF_STARTUP_VALUE_NAME: &str = "LaunchAtStartup";
#[cfg(target_os = "windows")]
const STARTUP_TASK_ID: &str = "TickNestStartup";
// Give a newly shown window a short grace period before auto-hiding on focus loss.
const SHOW_FOCUS_GRACE: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Task {
    title: String,
}

fn tasks_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;

    fs::create_dir_all(&app_data_dir).map_err(|e| {
        format!(
            "Failed to create app data directory at {}: {e}",
            app_data_dir.display()
        )
    })?;

    Ok(app_data_dir.join("tasks.json"))
}

fn write_tasks_file(path: &PathBuf, tasks: &[Task]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(tasks)
        .map_err(|e| format!("Failed to serialize tasks: {e}"))?;

    let temp_path = path.with_extension("json.tmp");

    let mut temp_file = fs::File::create(&temp_path)
        .map_err(|e| format!("Failed to create temp tasks file at {}: {e}", temp_path.display()))?;
    temp_file
        .write_all(json.as_bytes())
        .map_err(|e| format!("Failed to write temp tasks file at {}: {e}", temp_path.display()))?;
    temp_file
        .sync_all()
        .map_err(|e| format!("Failed to flush temp tasks file at {}: {e}", temp_path.display()))?;

    if path.exists() {
        let _ = fs::remove_file(path);
    }

    fs::rename(&temp_path, path).map_err(|e| {
        format!(
            "Failed to replace tasks file from {} to {}: {e}",
            temp_path.display(),
            path.display()
        )
    })
}

#[tauri::command]
fn load_tasks(app: tauri::AppHandle) -> Result<Vec<Task>, String> {
    let path = tasks_file_path(&app)?;

    if !path.exists() {
        let tasks: Vec<Task> = vec![];
        write_tasks_file(&path, &tasks)?;
        return Ok(tasks);
    }

    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read tasks file at {}: {e}", path.display()))?;

    if content.trim().is_empty() {
        return Ok(vec![]);
    }

    let tasks: Vec<Task> = serde_json::from_str(&content)
        .map_err(|e| format!("Invalid tasks.json format at {}: {e}", path.display()))?;

    Ok(tasks)
}

#[tauri::command]
fn save_tasks(app: tauri::AppHandle, tasks: Vec<Task>) -> Result<(), String> {
    let path = tasks_file_path(&app)?;
    write_tasks_file(&path, &tasks)
}

#[tauri::command]
async fn hide_window(window: tauri::Window) {
    let _ = window.hide();
}

fn env_flag_enabled(name: &str) -> bool {
    match std::env::var(name) {
        Ok(value) => matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        Err(_) => false,
    }
}

fn place_window_bottom_right(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Result<(), tauri::Error> {
    let Some(monitor) = app.primary_monitor()? else {
        return Ok(());
    };

    let work_area = monitor.work_area();
    let window_size = window.outer_size()?;

    let margin_x: i32 = 12;
    let margin_y: i32 = 12;

    let min_x = work_area.position.x;
    let min_y = work_area.position.y;
    let max_x = work_area.position.x + work_area.size.width as i32 - window_size.width as i32;
    let max_y = work_area.position.y + work_area.size.height as i32 - window_size.height as i32;

    let desired_x = work_area.position.x + work_area.size.width as i32 - window_size.width as i32 - margin_x;
    let desired_y = work_area.position.y + work_area.size.height as i32 - window_size.height as i32 - margin_y;

    let clamped_x = desired_x.clamp(min_x, max_x.max(min_x));
    let clamped_y = desired_y.clamp(min_y, max_y.max(min_y));

    window.set_position(tauri::PhysicalPosition::new(clamped_x, clamped_y))?;
    Ok(())
}

fn show_and_focus(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    last_shown_at: &Arc<Mutex<Option<Instant>>>,
) {
    // Record the show time so the focus-loss handler doesn't hide the window
    // during the initial show/focus sequence.
    if let Ok(mut shown_at) = last_shown_at.lock() {
        *shown_at = Some(Instant::now());
    }

    let _ = place_window_bottom_right(app, window);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        force_foreground(hwnd);
    }
}

#[cfg(target_os = "windows")]
fn force_foreground(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow,
    };

    unsafe {
        let foreground = GetForegroundWindow();
        let foreground_thread = GetWindowThreadProcessId(foreground, None);
        let current_thread = GetCurrentThreadId();
        let attached = foreground_thread != 0
            && foreground_thread != current_thread
            && AttachThreadInput(current_thread, foreground_thread, true).as_bool();

        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(Some(hwnd));

        if attached {
            let _ = AttachThreadInput(current_thread, foreground_thread, false);
        }
    }
}

#[cfg(target_os = "windows")]
fn is_packaged() -> bool {
    Package::Current().is_ok()
}

#[cfg(not(target_os = "windows"))]
fn is_packaged() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn startup_exe_command() -> Result<String, String> {
    let exe_path = std::env::current_exe().map_err(|e| format!("Failed to get exe path: {e}"))?;
    Ok(format!("\"{}\"", exe_path.display()))
}

#[cfg(target_os = "windows")]
fn windows_run_key() -> Result<RegKey, String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (run_key, _) = hkcu
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .map_err(|e| format!("Failed to open startup registry key: {e}"))?;
    Ok(run_key)
}

#[cfg(target_os = "windows")]
fn windows_prefs_key() -> Result<RegKey, String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (prefs_key, _) = hkcu
        .create_subkey(APP_PREFS_REG_PATH)
        .map_err(|e| format!("Failed to open app prefs registry key: {e}"))?;
    Ok(prefs_key)
}

#[cfg(target_os = "windows")]
fn startup_preference() -> Option<bool> {
    let prefs_key = windows_prefs_key().ok()?;
    let pref: Result<u32, _> = prefs_key.get_value(APP_PREF_STARTUP_VALUE_NAME);
    pref.ok().map(|value| value != 0)
}

#[cfg(target_os = "windows")]
fn set_startup_preference(enabled: bool) -> Result<(), String> {
    let pref_value: u32 = if enabled { 1 } else { 0 };
    windows_prefs_key()?
        .set_value(APP_PREF_STARTUP_VALUE_NAME, &pref_value)
        .map_err(|e| format!("Failed to persist startup preference: {e}"))
}

#[cfg(target_os = "windows")]
fn startup_task() -> Result<StartupTask, String> {
    StartupTask::GetAsync(&windows::core::HSTRING::from(STARTUP_TASK_ID))
        .map_err(|e| format!("Failed to get startup task: {e}"))?
        .get()
        .map_err(|e| format!("Failed to resolve startup task: {e}"))
}

#[cfg(target_os = "windows")]
fn startup_task_state() -> Result<StartupTaskState, String> {
    startup_task()?
        .State()
        .map_err(|e| format!("Failed to read startup task state: {e}"))
}

#[cfg(target_os = "windows")]
fn set_startup_task(enabled: bool) -> Result<StartupTaskState, String> {
    let task = startup_task()?;
    if enabled {
        task.RequestEnableAsync()
            .map_err(|e| format!("Failed to request startup enable: {e}"))?
            .get()
            .map_err(|e| format!("Failed to resolve startup enable: {e}"))
    } else {
        task.Disable()
            .map_err(|e| format!("Failed to disable startup task: {e}"))?;
        Ok(StartupTaskState::Disabled)
    }
}

#[cfg(target_os = "windows")]
fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Ok(());
    }

    let run_key = windows_run_key()?;
    if enabled {
        let exe_path_quoted = startup_exe_command()?;
        run_key
            .set_value(STARTUP_REG_VALUE_NAME, &exe_path_quoted)
            .map_err(|e| format!("Failed to set startup registry value: {e}"))?;
    } else {
        let _ = run_key.delete_value(STARTUP_REG_VALUE_NAME);
    }

    set_startup_preference(enabled)
}

#[cfg(target_os = "windows")]
fn launch_at_startup_enabled() -> Result<bool, String> {
    if is_packaged() {
        let desired = startup_preference().unwrap_or(true);
        if desired && startup_task_state()? == StartupTaskState::Disabled {
            // First run or the task was never enabled: turn it on once.
            // If Windows has disabled it by user/policy, this is a no-op.
            let _ = set_startup_task(true);
        }

        return Ok(startup_task_state()? == StartupTaskState::Enabled);
    }

    if cfg!(debug_assertions) {
        return Ok(false);
    }

    let enabled = startup_preference().unwrap_or(true);
    set_windows_autostart(enabled)?;
    Ok(enabled)
}

#[cfg(target_os = "windows")]
fn set_startup(enabled: bool) -> Result<bool, String> {
    if is_packaged() {
        let state = set_startup_task(enabled)?;
        set_startup_preference(enabled)?;
        return Ok(state == StartupTaskState::Enabled);
    }

    set_windows_autostart(enabled)?;
    Ok(enabled)
}

#[cfg(not(target_os = "windows"))]
fn launch_at_startup_enabled() -> Result<bool, String> {
    Ok(false)
}

#[cfg(not(target_os = "windows"))]
fn set_startup(_enabled: bool) -> Result<bool, String> {
    Ok(false)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let last_shown_at: Arc<Mutex<Option<Instant>>> = Arc::new(Mutex::new(None));
    let last_shown_at_for_single = last_shown_at.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus(app, &window, &last_shown_at_for_single);
            }
        }))
        .setup(move |app| {
            let last_shown_at_for_tray = last_shown_at.clone();
            let last_shown_at_for_events = last_shown_at.clone();

            let launch_at_startup = match launch_at_startup_enabled() {
                Ok(value) => value,
                Err(err) => {
                    eprintln!("[TickNest] Startup setup failed: {err}");
                    false
                }
            };

            let main_window = app.get_webview_window("main").expect("main window not found");
            let app_handle = app.handle().clone();

            // Initial positioning
            place_window_bottom_right(&app_handle, &main_window)?;

            // Show the window on the very first launch so the app is discoverable
            // (especially for Store certification). Subsequent launches stay tray-first.
            let first_run = app
                .path()
                .app_data_dir()
                .map(|dir| !dir.join("tasks.json").exists())
                .unwrap_or(false);

            if first_run {
                show_and_focus(&app_handle, &main_window, &last_shown_at);
            }

            // Tray icon setup (use explicit asset for reliable updates)
            let icon = tauri::include_image!("icons/32x32.png");
            let startup_item = CheckMenuItem::with_id(
                app,
                STARTUP_MENU_ID,
                "Launch at startup",
                true,
                launch_at_startup,
                None::<&str>,
            )?;
            let startup_item_for_events = startup_item.clone();
            let exit_item = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&startup_item, &exit_item])?;
            let _tray = TrayIconBuilder::new()
                .icon(icon)
                .menu(&tray_menu)
                // Left-click shows the window; right-click opens the menu.
                // Without this, the left-click menu steals focus and the
                // auto-hide handler immediately hides the window.
                .show_menu_on_left_click(false)
                .on_tray_icon_event(move |tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            show_and_focus(app, &window, &last_shown_at_for_tray);
                        }
                    }
                })
                .on_menu_event(move |app, event| {
                    let event_id = event.id().as_ref();
                    if event_id == STARTUP_MENU_ID {
                        let currently_enabled = launch_at_startup_enabled().unwrap_or(false);
                        let next_value = !currently_enabled;

                        if let Err(err) = set_startup(next_value) {
                            eprintln!("[TickNest] Failed to update startup setting: {err}");
                        }

                        let actual = launch_at_startup_enabled().unwrap_or(false);
                        let _ = startup_item_for_events.set_checked(actual);
                    } else if event_id == "exit" {
                        app.exit(0);
                    }
                })
                .build(app)?;

            let app_handle_for_events = app_handle.clone();
            let window_for_events = main_window.clone();
            let auto_hide_enabled = !env_flag_enabled("TICKNEST_DISABLE_AUTO_HIDE");
            main_window.on_window_event(move |event| match event {
                WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Resized(_) => {
                    let _ = place_window_bottom_right(&app_handle_for_events, &window_for_events);
                }
                WindowEvent::Focused(false) if auto_hide_enabled => {
                    let recently_shown = last_shown_at_for_events
                        .lock()
                        .ok()
                        .and_then(|shown_at| *shown_at)
                        .map(|shown_at| shown_at.elapsed() < SHOW_FOCUS_GRACE)
                        .unwrap_or(false);

                    if recently_shown {
                        return;
                    }

                    let _ = window_for_events.hide();
                }
                _ => {}
            });

            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![hide_window, load_tasks, save_tasks])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
