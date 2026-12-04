mod store;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use store::StoreFile;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};
#[cfg(target_os = "windows")]
use winreg::enums::HKEY_CURRENT_USER;
#[cfg(target_os = "windows")]
use winreg::RegKey;
#[cfg(target_os = "windows")]
use windows::ApplicationModel::{Package, StartupTask, StartupTaskState};

const STARTUP_MENU_ID: &str = "launch-at-startup";
const HISTORY_MENU_ID: &str = "history";
const COMPACT_WIDTH: f64 = 360.0;
const COMPACT_HEIGHT: f64 = 557.0;
const HISTORY_WIDTH: f64 = 780.0;
const HISTORY_HEIGHT: f64 = 660.0;
const STARTUP_REG_VALUE_NAME: &str = "TickNest";
#[cfg(target_os = "windows")]
const APP_PREFS_REG_PATH: &str = "Software\\TickNest";
#[cfg(target_os = "windows")]
const APP_PREF_STARTUP_VALUE_NAME: &str = "LaunchAtStartup";
#[cfg(target_os = "windows")]
const STARTUP_TASK_ID: &str = "TickNestStartup";

struct ViewMode(Arc<AtomicBool>);

fn load_state(app: &tauri::AppHandle) -> Result<StoreFile, String> {
    let mut state = store::load(app)?;
    if store::prune(&mut state, store::now_ms()) {
        store::save(app, &state)?;
    }
    Ok(state)
}

fn persist(app: &tauri::AppHandle, state: &StoreFile) -> Result<(), String> {
    store::save(app, state)
}

#[tauri::command]
fn get_state(app: tauri::AppHandle) -> Result<StoreFile, String> {
    load_state(&app)
}

#[tauri::command]
fn add_task(
    window: tauri::WebviewWindow,
    title: String,
    html: Option<String>,
) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::add_task(&mut state, &title, html.as_deref(), store::now_ms());
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn complete_task(window: tauri::WebviewWindow, id: String) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::complete_task(&mut state, &id, store::now_ms());
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn update_task(
    window: tauri::WebviewWindow,
    id: String,
    title: String,
    html: Option<String>,
) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::update_task(&mut state, &id, &title, html.as_deref());
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn restore_task(
    window: tauri::WebviewWindow,
    id: String,
    index: Option<usize>,
) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::restore_task(&mut state, &id, index);
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn delete_task(window: tauri::WebviewWindow, id: String) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::delete_task(&mut state, &id);
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn reorder_tasks(window: tauri::WebviewWindow, ids: Vec<String>) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::reorder_active(&mut state, &ids);
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn set_retention_days(window: tauri::WebviewWindow, days: u32) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    state.settings.history_retention_days = store::clamp_retention_days(days);
    store::prune(&mut state, store::now_ms());
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn clear_history(window: tauri::WebviewWindow) -> Result<StoreFile, String> {
    let app = window.app_handle();
    let mut state = load_state(app)?;
    store::clear_history(&mut state);
    persist(app, &state)?;
    Ok(state)
}

#[tauri::command]
fn set_view(
    window: tauri::WebviewWindow,
    view: String,
    mode: tauri::State<'_, ViewMode>,
) -> Result<(), String> {
    if view == "history" {
        mode.0.store(true, Ordering::SeqCst);

        let (width, height) =
            fit_history_size(&window).unwrap_or((HISTORY_WIDTH, HISTORY_HEIGHT));

        let _ = window.set_min_size(Some(tauri::LogicalSize::new(520.0, 420.0)));
        window
            .set_size(tauri::LogicalSize::new(width, height))
            .map_err(|e| format!("Failed to resize window: {e}"))?;
        let _ = window.set_resizable(true);
        let _ = window.set_always_on_top(false);
        center_window(&window, width, height)
            .map_err(|e| format!("Failed to center window: {e}"))?;
    } else {
        mode.0.store(false, Ordering::SeqCst);

        let _ = window.set_min_size(None::<tauri::Size>);
        window
            .set_size(tauri::LogicalSize::new(COMPACT_WIDTH, COMPACT_HEIGHT))
            .map_err(|e| format!("Failed to resize window: {e}"))?;
        let _ = window.set_resizable(false);
        let _ = window.set_always_on_top(true);
        let _ = place_window_bottom_right(window.app_handle(), &window);
    }

    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
async fn hide_window(window: tauri::Window) {
    let _ = window.hide();
}

fn fit_history_size(window: &tauri::WebviewWindow) -> Result<(f64, f64), tauri::Error> {
    let Some(monitor) = window.current_monitor()? else {
        return Ok((HISTORY_WIDTH, HISTORY_HEIGHT));
    };

    let scale = window.scale_factor()?;
    let work_area = monitor.work_area();
    let max_width = work_area.size.width as f64 / scale - 24.0;
    let max_height = work_area.size.height as f64 / scale - 24.0;

    Ok((
        HISTORY_WIDTH.min(max_width).max(520.0),
        HISTORY_HEIGHT.min(max_height).max(420.0),
    ))
}

fn center_window(
    window: &tauri::WebviewWindow,
    width: f64,
    height: f64,
) -> Result<(), tauri::Error> {
    let Some(monitor) = window.current_monitor()? else {
        return Ok(());
    };

    let scale = window.scale_factor()?;
    let window_width = (width * scale) as i32;
    let window_height = (height * scale) as i32;
    let work_area = monitor.work_area();

    let max_x = work_area.position.x + work_area.size.width as i32 - window_width;
    let max_y = work_area.position.y + work_area.size.height as i32 - window_height;

    let x = (work_area.position.x + (work_area.size.width as i32 - window_width) / 2)
        .clamp(work_area.position.x, max_x.max(work_area.position.x));
    let y = (work_area.position.y + (work_area.size.height as i32 - window_height) / 2)
        .clamp(work_area.position.y, max_y.max(work_area.position.y));

    window.set_position(tauri::PhysicalPosition::new(x, y))?;
    Ok(())
}

#[tauri::command]
fn take_recovery_notice() -> Option<String> {
    store::take_recovery_notice()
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

fn show_and_focus(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let history_open = app
        .try_state::<ViewMode>()
        .map(|mode| mode.0.load(Ordering::SeqCst))
        .unwrap_or(false);

    if !history_open {
        let _ = place_window_bottom_right(app, window);
    }

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        paint_window_border(hwnd);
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
fn is_foreground_window(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    unsafe { GetForegroundWindow() == hwnd }
}

#[cfg(target_os = "windows")]
fn paint_window_border(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};

    // Windows 11 paints a 1px border around the window. DWMWA_COLOR_NONE
    // removes the accent color but leaves a white line, so match the top of
    // the app's frame instead.
    const BORDER_COLOR: u32 = 0x0084_CEF7; // COLORREF for #F7CE84

    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &BORDER_COLOR as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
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
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                show_and_focus(app, &window);
            }
        }))
        .setup(|app| {
            let launch_at_startup = match launch_at_startup_enabled() {
                Ok(value) => value,
                Err(err) => {
                    eprintln!("[TickNest] Startup setup failed: {err}");
                    false
                }
            };

            let main_window = app.get_webview_window("main").expect("main window not found");
            let app_handle = app.handle().clone();

            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = main_window.hwnd() {
                paint_window_border(hwnd);
            }

            let history_mode = Arc::new(AtomicBool::new(false));
            app.manage(ViewMode(history_mode.clone()));

            // Initial positioning
            place_window_bottom_right(&app_handle, &main_window)?;

            // Show the window on the very first launch so the app is discoverable
            // (especially for Store certification). Subsequent launches stay tray-first.
            let first_run = store::tasks_file_path(app.handle())
                .map(|path| !path.exists())
                .unwrap_or(false);

            if first_run {
                show_and_focus(&app_handle, &main_window);
            }

            // Tray icon setup (use explicit asset for reliable updates)
            let icon = tauri::include_image!("icons/32x32.png");
            let history_item = MenuItem::with_id(app, HISTORY_MENU_ID, "History…", true, None::<&str>)?;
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
            let tray_menu = Menu::with_items(app, &[&history_item, &startup_item, &exit_item])?;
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
                            show_and_focus(app, &window);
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
                    } else if event_id == HISTORY_MENU_ID {
                        if let Some(window) = app.get_webview_window("main") {
                            show_and_focus(app, &window);
                            let _ = app.emit("ticknest://open-history", ());
                        }
                    } else if event_id == "exit" {
                        app.exit(0);
                    }
                })
                .build(app)?;

            let app_handle_for_events = app_handle.clone();
            let window_for_events = main_window.clone();
            let has_focus = Arc::new(AtomicBool::new(false));
            let history_mode_for_events = history_mode.clone();
            let auto_hide_enabled = !env_flag_enabled("TICKNEST_DISABLE_AUTO_HIDE");
            main_window.on_window_event(move |event| match event {
                WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Resized(_) => {
                    if !history_mode_for_events.load(Ordering::SeqCst) {
                        let _ = place_window_bottom_right(&app_handle_for_events, &window_for_events);
                    }
                }
                WindowEvent::Focused(true) => {
                    has_focus.store(true, Ordering::SeqCst);
                }
                WindowEvent::Focused(false) => {
                    #[cfg(target_os = "windows")]
                    {
                        if let Ok(hwnd) = window_for_events.hwnd() {
                            if is_foreground_window(hwnd) {
                                // The window still owns the foreground; this is a
                                // spurious focus event from the show/focus sequence.
                                has_focus.store(true, Ordering::SeqCst);
                                return;
                            }
                        }
                    }

                    let had_focus = has_focus.swap(false, Ordering::SeqCst);
                    if auto_hide_enabled
                        && !history_mode_for_events.load(Ordering::SeqCst)
                        && had_focus
                    {
                        let _ = window_for_events.hide();
                    }
                }
                _ => {}
            });

            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            hide_window,
            get_state,
            add_task,
            complete_task,
            update_task,
            restore_task,
            delete_task,
            reorder_tasks,
            set_retention_days,
            clear_history,
            set_view,
            take_recovery_notice
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
