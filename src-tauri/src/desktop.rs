use std::{
    fs, io,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    async_runtime::{self, JoinHandle},
    App, AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, State, WebviewWindow,
    WebviewWindowBuilder,
};
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
use tauri::{
    menu::{MenuBuilder, MenuItem},
    tray::TrayIcon,
};
use tauri_plugin_autostart::ManagerExt;

#[cfg(target_os = "macos")]
use crate::pet_input::macos::{self, InputStatus};

const SCALE_RANGE: std::ops::RangeInclusive<u16> = 25..=150;
const OPACITY_RANGE: std::ops::RangeInclusive<u16> = 10..=100;
#[cfg(target_os = "macos")]
const MACOS_SETTINGS_HEIGHT: f64 = 722.0;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub enum Character {
    #[default]
    一二,
    布布,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Preferences {
    character: Character,
    scale: u16,
    opacity: u16,
    always_on_top: bool,
    key_projection: bool,
    devices_face_pet: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            character: Character::一二,
            scale: 100,
            opacity: 100,
            always_on_top: true,
            key_projection: false,
            devices_face_pet: false,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum PreferenceChange {
    Character(Character),
    Scale(u16),
    Opacity(u16),
    AlwaysOnTop(bool),
    KeyProjection(bool),
    DevicesFacePet(bool),
    Autostart(bool),
    #[cfg(target_os = "macos")]
    OverFullscreen(bool),
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
struct Position {
    x: i32,
    y: i32,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct SavedSettings {
    preferences: Preferences,
    position: Option<Position>,
    remote_position: Option<Position>,
    #[cfg(target_os = "macos")]
    macos_input_paused: bool,
    #[cfg(target_os = "macos")]
    macos_over_fullscreen: bool,
}

struct SettingsFile {
    path: PathBuf,
    saved: SavedSettings,
    pending_save: Option<JoinHandle<()>>,
}

impl SettingsFile {
    fn load(path: PathBuf) -> Self {
        let mut saved = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                eprintln!("failed to read pet settings: {error}");
                SavedSettings::default()
            }),
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    eprintln!("failed to open pet settings: {error}");
                }
                SavedSettings::default()
            }
        };
        if !SCALE_RANGE.contains(&saved.preferences.scale) {
            saved.preferences.scale = 100;
        }
        if !OPACITY_RANGE.contains(&saved.preferences.opacity) {
            saved.preferences.opacity = 100;
        }
        Self {
            path,
            saved,
            pending_save: None,
        }
    }

    fn save(&self) -> io::Result<()> {
        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory)?;
        }
        let temp = self
            .path
            .with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&temp, serde_json::to_vec(&self.saved)?)?;
        fs::rename(&temp, &self.path)
    }
}

pub struct Desktop {
    file: Mutex<SettingsFile>,
    base_size: LogicalSize<f64>,
    settings_window: Mutex<()>,
    remote_connected: AtomicBool,
    remote_snapshot: Mutex<Value>,
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    visible: AtomicBool,
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    paused: AtomicBool,
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    click_through: AtomicBool,
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    settings_focused: AtomicBool,
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    tray_items: OnceLock<TrayItems>,
    #[cfg(target_os = "linux")]
    context_menu: OnceLock<tauri::menu::Menu<tauri::Wry>>,
}

impl Desktop {
    fn size(&self, scale: u16) -> LogicalSize<f64> {
        let factor = f64::from(scale) / 100.0;
        LogicalSize::new(
            self.base_size.width * factor,
            self.base_size.height * factor,
        )
    }

    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    pub fn input_enabled(&self) -> bool {
        self.visible.load(Ordering::Relaxed)
            && !self.paused.load(Ordering::Relaxed)
            && !self.settings_focused.load(Ordering::Relaxed)
    }

    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    fn input_enabled(&self) -> bool {
        true
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetSettings {
    preferences: Preferences,
    input_enabled: bool,
    autostart: bool,
    #[cfg(windows)]
    game_mode: bool,
    #[cfg(target_os = "macos")]
    macos_input: InputStatus,
    #[cfg(target_os = "macos")]
    over_fullscreen: bool,
    #[cfg(target_os = "linux")]
    linux_input: crate::pet_input::linux::InputStatus,
}

#[tauri::command]
pub fn get_pet_settings(app: AppHandle, desktop: State<'_, Desktop>) -> PetSettings {
    #[cfg(target_os = "macos")]
    let macos_input = {
        let paused = desktop.file.lock().unwrap().saved.macos_input_paused;
        macos::sync(&app, paused)
    };
    #[cfg(target_os = "macos")]
    let over_fullscreen = desktop.file.lock().unwrap().saved.macos_over_fullscreen;
    PetSettings {
        preferences: desktop.file.lock().unwrap().saved.preferences,
        input_enabled: desktop.input_enabled(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        #[cfg(windows)]
        game_mode: crate::game_mode::is_elevated(),
        #[cfg(target_os = "macos")]
        macos_input,
        #[cfg(target_os = "macos")]
        over_fullscreen,
        #[cfg(target_os = "linux")]
        linux_input: app
            .try_state::<crate::pet_input::linux::PetInput>()
            .map(|input| input.status())
            .unwrap_or(crate::pet_input::linux::InputStatus::Unavailable),
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_macos_input(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    enabled: bool,
) -> Result<InputStatus, String> {
    if window.label() != "settings" {
        return Err("请从桌宠设置调整键鼠同步".into());
    }
    let app = window.app_handle();
    let paused = !enabled;
    {
        let mut file = desktop.file.lock().unwrap();
        let previous = file.saved.macos_input_paused;
        if previous != paused {
            file.saved.macos_input_paused = paused;
            if let Err(error) = file.save() {
                file.saved.macos_input_paused = previous;
                return Err(error.to_string());
            }
            if let Some(task) = file.pending_save.take() {
                task.abort();
            }
        }
    }
    if enabled {
        macos::request_permission();
    }
    Ok(macos::sync(app, paused))
}

#[tauri::command]
pub fn set_pet_preference(
    app: AppHandle,
    desktop: State<'_, Desktop>,
    change: PreferenceChange,
) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("找不到桌宠窗口")?;
    match change {
        PreferenceChange::Scale(scale) => {
            if !SCALE_RANGE.contains(&scale) {
                return Err("不支持这个尺寸".into());
            }
            if scale == desktop.file.lock().unwrap().saved.preferences.scale {
                return Ok(());
            }
            resize_window(&window, desktop.size(scale)).map_err(|error| error.to_string())?;
            if let Some(remote) = app.get_webview_window("pet-remote") {
                resize_window(&remote, desktop.size(scale)).map_err(|error| error.to_string())?;
            }
        }
        PreferenceChange::AlwaysOnTop(value) => {
            window
                .set_always_on_top(value)
                .map_err(|error| error.to_string())?;
            if let Some(remote) = app.get_webview_window("pet-remote") {
                remote
                    .set_always_on_top(value)
                    .map_err(|error| error.to_string())?;
            }
        }
        PreferenceChange::Autostart(enabled) => {
            let manager = app.autolaunch();
            let result = if enabled {
                manager.enable()
            } else {
                manager.disable()
            };
            return result.map_err(|error| error.to_string());
        }
        #[cfg(target_os = "macos")]
        PreferenceChange::OverFullscreen(enabled) => {
            set_over_fullscreen(&app, enabled).map_err(|error| error.to_string())?;
            if let Some(settings) = app.get_webview_window("settings") {
                let _ = settings.set_focus();
            }
        }
        _ => {}
    }
    let mut file = desktop.file.lock().unwrap();
    match change {
        PreferenceChange::Character(value) => file.saved.preferences.character = value,
        PreferenceChange::Scale(value) => file.saved.preferences.scale = value,
        PreferenceChange::Opacity(value) => {
            if !OPACITY_RANGE.contains(&value) {
                return Err("透明度需在 10% 到 100% 之间".into());
            }
            if file.saved.preferences.opacity == value {
                return Ok(());
            }
            file.saved.preferences.opacity = value;
        }
        PreferenceChange::AlwaysOnTop(value) => file.saved.preferences.always_on_top = value,
        PreferenceChange::KeyProjection(value) => file.saved.preferences.key_projection = value,
        PreferenceChange::DevicesFacePet(value) => file.saved.preferences.devices_face_pet = value,
        PreferenceChange::Autostart(_) => unreachable!(),
        #[cfg(target_os = "macos")]
        PreferenceChange::OverFullscreen(value) => file.saved.macos_over_fullscreen = value,
    }
    let preferences = file.saved.preferences;
    let saved = if matches!(
        change,
        PreferenceChange::Scale(_) | PreferenceChange::Opacity(_)
    ) {
        schedule_settings_save(&app, &mut file);
        Ok(())
    } else {
        if let Some(task) = file.pending_save.take() {
            task.abort();
        }
        file.save()
    };
    drop(file);
    if matches!(
        change,
        PreferenceChange::Character(_)
            | PreferenceChange::Opacity(_)
            | PreferenceChange::KeyProjection(_)
            | PreferenceChange::DevicesFacePet(_)
    ) {
        window
            .emit("pet-preferences", preferences)
            .map_err(|error| error.to_string())?;
        let _ = app.emit_to("pet-remote", "pet-preferences", preferences);
    }
    saved.map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_remote_pet_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    app.state::<Desktop>()
        .remote_connected
        .store(visible, Ordering::Relaxed);
    update_remote_window_visibility(&app)
}

#[tauri::command]
pub fn sync_remote_pet_state(desktop: State<'_, Desktop>, state: Value) {
    *desktop.remote_snapshot.lock().unwrap() = state;
}

#[tauri::command]
pub fn get_remote_pet_state(desktop: State<'_, Desktop>) -> Value {
    desktop.remote_snapshot.lock().unwrap().clone()
}

#[tauri::command]
pub fn emit_remote_pet_event(app: AppHandle, event: Value) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("pet-remote") {
        window
            .emit("pet-remote-event", event)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// 对方桌宠窗口的捏脸/摸头手势经主窗口的 WebSocket 连接转发。
#[tauri::command]
pub fn forward_remote_gesture(app: AppHandle, action: Value) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .emit("pet-remote-gesture", action)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn update_remote_window_visibility(app: &AppHandle) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    let connected = desktop.remote_connected.load(Ordering::Relaxed);
    #[cfg(any(windows, target_os = "macos"))]
    let visible = connected && desktop.visible.load(Ordering::Relaxed);
    #[cfg(not(any(windows, target_os = "macos")))]
    let visible = connected;
    show_remote_window(app, visible)
}

fn show_remote_window(app: &AppHandle, visible: bool) -> Result<(), String> {
    if !visible {
        if let Some(window) = app.get_webview_window("pet-remote") {
            window.hide().map_err(|error| error.to_string())?;
        }
        return Ok(());
    }

    let desktop = app.state::<Desktop>();
    let preferences = desktop.file.lock().unwrap().saved.preferences;
    let size = desktop.size(preferences.scale);
    let main = app.get_webview_window("main").ok_or("找不到桌宠窗口")?;
    // 窗口在 setup 阶段已创建，这里只调整位置并显示，避免运行时再建 WebView。
    let window = app
        .get_webview_window("pet-remote")
        .ok_or("对方桌宠窗口尚未初始化")?;
    resize_window(&window, size).map_err(|error| error.to_string())?;
    window
        .set_always_on_top(preferences.always_on_top)
        .map_err(|error| error.to_string())?;

    let saved = desktop.file.lock().unwrap().saved.remote_position;
    let position = saved
        .filter(|at| position_is_reachable(&window, *at, size))
        .map(|at| PhysicalPosition::new(at.x, at.y))
        .unwrap_or_else(|| remote_default_position(&main, size));
    window
        .set_position(position)
        .map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())
}

fn remote_default_position(main: &WebviewWindow, size: LogicalSize<f64>) -> PhysicalPosition<i32> {
    let monitor = main
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| main.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return PhysicalPosition::new(0, 0);
    };
    let area = monitor.work_area();
    let remote_size = size.to_physical::<i32>(monitor.scale_factor());
    let (Ok(position), Ok(main_size)) = (main.outer_position(), main.outer_size()) else {
        return bottom_right(&monitor, size);
    };
    let gap = (12.0 * monitor.scale_factor()).round() as i32;
    let right = position.x + main_size.width as i32 + gap;
    let left = position.x - remote_size.width - gap;
    if right + remote_size.width <= area.position.x + area.size.width as i32
        && position.y >= area.position.y
    {
        return PhysicalPosition::new(right, position.y);
    }
    if left >= area.position.x {
        return PhysicalPosition::new(left, position.y);
    }
    bottom_right(&monitor, size)
}

#[tauri::command]
pub async fn open_pet_settings(app: AppHandle) -> Result<(), String> {
    async_runtime::spawn_blocking(move || show_settings(&app))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

fn show_settings(app: &AppHandle) -> tauri::Result<()> {
    let desktop = app.state::<Desktop>();
    let _opening = desktop.settings_window.lock().unwrap();
    if let Some(window) = app.get_webview_window("settings") {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }

    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "settings")
        .expect("desktop settings window is configured");
    let builder = WebviewWindowBuilder::from_config(app, config)?;
    #[cfg(target_os = "macos")]
    let builder = builder.inner_size(config.width, MACOS_SETTINGS_HEIGHT);
    #[cfg(windows)]
    let builder = {
        let tray = app
            .tray_by_id("pet-tray")
            .expect("Windows tray is configured");
        // Set the owner at creation so the shell never sees an independent taskbar window.
        builder.owner_raw(tray_owner(&tray)?)
    };
    let window = builder.build()?;
    window.show()?;
    window.set_focus()
}

#[cfg(windows)]
fn tray_owner(tray: &TrayIcon) -> tauri::Result<windows::Win32::Foundation::HWND> {
    let owner = tray.with_inner_tray_icon(|icon| icon.window_handle() as usize)?;
    Ok(windows::Win32::Foundation::HWND(owner as *mut _))
}

#[cfg(target_os = "macos")]
fn set_over_fullscreen(app: &AppHandle, enabled: bool) -> tauri::Result<()> {
    app.set_activation_policy(if enabled {
        tauri::ActivationPolicy::Accessory
    } else {
        tauri::ActivationPolicy::Regular
    })?;
    for label in ["main", "pet-remote", "pet-menu"] {
        if let Some(window) = app.get_webview_window(label) {
            crate::dock_menu::set_overlay(&window, enabled)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn with_launch_policy(mut app: App) -> App {
    let over_fullscreen = app.path().app_config_dir().is_ok_and(|directory| {
        SettingsFile::load(directory.join("desktop.json"))
            .saved
            .macos_over_fullscreen
    });
    if over_fullscreen {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    app
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn set_settings_focus(app: &AppHandle, focused: bool) {
    let desktop = app.state::<Desktop>();
    if desktop.settings_focused.swap(focused, Ordering::Relaxed) != focused {
        let _ = app.emit_to("main", "pet-input-enabled", desktop.input_enabled());
    }
}

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .expect("desktop pet window is configured")
        .clone();
    let file = SettingsFile::load(app.path().app_config_dir()?.join("desktop.json"));
    let initial = file.saved.preferences;
    let position = file.saved.position;
    #[cfg(target_os = "macos")]
    let macos_input_paused = file.saved.macos_input_paused;
    #[cfg(target_os = "macos")]
    let macos_over_fullscreen = file.saved.macos_over_fullscreen;
    app.manage(Desktop {
        file: Mutex::new(file),
        base_size: LogicalSize::new(config.width, config.height),
        settings_window: Mutex::new(()),
        remote_connected: AtomicBool::new(false),
        remote_snapshot: Mutex::new(Value::Null),
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        visible: AtomicBool::new(true),
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        paused: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        click_through: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        settings_focused: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        tray_items: OnceLock::new(),
        #[cfg(target_os = "linux")]
        context_menu: OnceLock::new(),
    });

    let size = app.state::<Desktop>().size(initial.scale);
    #[cfg(target_os = "linux")]
    {
        config.skip_taskbar = true;
    }
    config.width = size.width;
    config.height = size.height;
    config.always_on_top = initial.always_on_top;
    config.visible = false;
    let builder = WebviewWindowBuilder::from_config(app, &config)?;
    #[cfg(target_os = "macos")]
    let builder = builder.visible_on_all_workspaces(true);
    #[cfg(windows)]
    let (builder, tray) = {
        let tray = app
            .tray_by_id("pet-tray")
            .expect("Windows tray is configured");
        // The tray owns the pet window, including while it has keyboard focus.
        (builder.owner_raw(tray_owner(&tray)?), tray)
    };
    let window = builder.build()?;
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::{BinExt, WidgetExt};

        // GTK falls back to 200×200 if the window's child requests no size.
        if let Some(content) = window.gtk_window()?.child() {
            content.set_size_request(1, 1);
        }
        if !crate::pet_input::linux::is_wayland() {
            crate::linux_presentation::install(&window)?;
        }
    }
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
        };
        let color = DWMWA_COLOR_NONE;
        // Windows 11 can draw a DWM border even on an undecorated pet window.
        // Older versions ignore this attribute.
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                std::ptr::from_ref(&color).cast(),
                std::mem::size_of_val(&color) as u32,
            )
        };
    }
    let result = match position {
        Some(position) if position_is_reachable(&window, position, size) => {
            window.set_position(PhysicalPosition::new(position.x, position.y))
        }
        _ => reset_position(&window, size),
    };
    if let Err(error) = result {
        eprintln!("failed to restore pet position: {error}");
    }
    #[cfg(windows)]
    setup_tray(app, &tray)?;
    #[cfg(target_os = "macos")]
    if let Some(tray) = app.tray_by_id("pet-tray") {
        setup_tray(app, &tray)?;
    }
    #[cfg(target_os = "linux")]
    {
        let tray = app.tray_by_id("pet-tray").expect("Linux tray is configured");
        // Tray menu handlers receive window context-menu events too. Register
        // just once so toggle actions are not applied twice.
        setup_tray(app, &tray)?;
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == "pet-menu")
            .expect("pet menu config");
        let builder = WebviewWindowBuilder::from_config(app, config)?;
        #[cfg(windows)]
        let builder = builder.owner(&window)?;
        #[cfg(target_os = "macos")]
        let builder = builder.visible_on_all_workspaces(true);
        builder.build()?;
    }
    // 启动时一次性创建对方桌宠窗口（保持隐藏）。运行时创建 WebView 需要切回主线程，
    // 若与「打开设置」同时发生会互相等待，导致整个应用未响应。
    {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == "pet-remote")
            .expect("remote pet window is configured")
            .clone();
        let builder = WebviewWindowBuilder::from_config(app, &config)?;
        #[cfg(windows)]
        let builder = builder.owner(&window)?;
        #[cfg(target_os = "macos")]
        let builder = builder.visible_on_all_workspaces(true);
        builder.build()?;
    }
    #[cfg(target_os = "macos")]
    if macos_over_fullscreen {
        set_over_fullscreen(app.handle(), true)?;
    }
    #[cfg(target_os = "macos")]
    crate::dock_menu::install(app.handle());
    #[cfg(target_os = "linux")]
    app.manage(crate::pet_input::linux::PetInput::start(app.handle().clone()));
    window.show()?;
    #[cfg(windows)]
    match crate::pet_input::PetInput::start(app.handle().clone()) {
        Ok(input) => {
            app.manage(input);
        }
        Err(error) => eprintln!("failed to start Windows background input: {error}"),
    }
    #[cfg(target_os = "macos")]
    macos::sync(app.handle(), macos_input_paused);
    if let Ok(position) = window.outer_position() {
        remember_position(app.handle(), position);
    }
    Ok(())
}

fn position_is_reachable(
    window: &WebviewWindow,
    position: Position,
    size: LogicalSize<f64>,
) -> bool {
    window.available_monitors().is_ok_and(|monitors| {
        monitors.iter().any(|monitor| {
            let area = monitor.work_area();
            let size = size.to_physical::<i32>(monitor.scale_factor());
            let margin = (50.0 * monitor.scale_factor()).round() as i32;
            let visible_width = position
                .x
                .saturating_add(size.width)
                .min(area.position.x + area.size.width as i32)
                .saturating_sub(position.x.max(area.position.x));
            let visible_height = position
                .y
                .saturating_add(size.height)
                .min(area.position.y + area.size.height as i32)
                .saturating_sub(position.y.max(area.position.y));
            visible_width >= margin && visible_height >= margin
        })
    })
}

fn reset_position(window: &WebviewWindow, size: LogicalSize<f64>) -> tauri::Result<()> {
    let monitor = window
        .primary_monitor()?
        .or_else(|| window.current_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        window.set_position(bottom_right(&monitor, size))?;
    }
    Ok(())
}

fn resize_window(window: &WebviewWindow, size: LogicalSize<f64>) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::GtkWindowExt;

        let handle = window.clone();
        window.run_on_main_thread(move || match handle.gtk_window() {
            Ok(native) => {
                // GTK uses the default size as a floor for non-resizable windows.
                let width = size.width.round() as i32;
                let height = size.height.round() as i32;
                native.set_default_size(width, height);
                native.resize(width, height);
            }
            Err(error) => eprintln!("failed to resize the GTK pet window: {error}"),
        })?;
    }
    #[cfg(not(target_os = "linux"))]
    window.set_size(size)?;
    if let (Ok(Some(monitor)), Ok(position)) = (window.current_monitor(), window.outer_position()) {
        let area = monitor.work_area();
        let size = size.to_physical::<i32>(monitor.scale_factor());
        let target = PhysicalPosition::new(
            position.x.clamp(
                area.position.x,
                area.position.x + (area.size.width as i32 - size.width).max(0),
            ),
            position.y.clamp(
                area.position.y,
                area.position.y + (area.size.height as i32 - size.height).max(0),
            ),
        );
        if target != position {
            if let Err(error) = window.set_position(target) {
                eprintln!("failed to keep resized pet on screen: {error}");
            }
        }
    }
    Ok(())
}

fn bottom_right(monitor: &Monitor, size: LogicalSize<f64>) -> PhysicalPosition<i32> {
    let area = monitor.work_area();
    let size = size.to_physical::<i32>(monitor.scale_factor());
    let margin = (16.0 * monitor.scale_factor()).round() as i32;
    PhysicalPosition::new(
        area.position.x + (area.size.width as i32 - size.width - margin).max(0),
        area.position.y + (area.size.height as i32 - size.height - margin).max(0),
    )
}

pub fn remember_position(app: &AppHandle, at: PhysicalPosition<i32>) {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let mut file = desktop.file.lock().unwrap();
    let position = Position { x: at.x, y: at.y };
    if file.saved.position == Some(position) {
        return;
    }
    file.saved.position = Some(position);
    schedule_settings_save(app, &mut file);
}

pub fn remember_remote_position(app: &AppHandle, at: PhysicalPosition<i32>) {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let mut file = desktop.file.lock().unwrap();
    let position = Position { x: at.x, y: at.y };
    if file.saved.remote_position == Some(position) {
        return;
    }
    file.saved.remote_position = Some(position);
    schedule_settings_save(app, &mut file);
}

fn schedule_settings_save(app: &AppHandle, file: &mut SettingsFile) {
    if let Some(task) = file.pending_save.take() {
        task.abort();
    }
    let app = app.clone();
    file.pending_save = Some(async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        flush_settings(&app);
    }));
}

#[cfg(target_os = "macos")]
pub fn pet_needs_recovery(app: &AppHandle) -> bool {
    app.try_state::<Desktop>().is_some_and(|desktop| {
        !desktop.visible.load(Ordering::Relaxed) || desktop.click_through.load(Ordering::Relaxed)
    })
}

pub fn focus_existing(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    if let Some(desktop) = app.try_state::<Desktop>() {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        if desktop.click_through.load(Ordering::Relaxed) {
            if let Err(error) = run_menu_action(app, MenuAction::DisablePassThrough) {
                eprintln!("恢复桌宠点击失败: {error}");
            }
        }
        let _ = set_visible(&window, &desktop, true);
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

pub fn flush_settings(app: &AppHandle) {
    if let Some(desktop) = app.try_state::<Desktop>() {
        let mut file = desktop.file.lock().unwrap();
        if file.pending_save.take().is_some() {
            if let Err(error) = file.save() {
                eprintln!("failed to save pet settings: {error}");
            }
        }
    }
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
struct TrayItems {
    visibility: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    click_through: MenuItem<tauri::Wry>,
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn setup_tray(app: &App, tray: &TrayIcon) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let items = TrayItems {
        visibility: item("visibility", "隐藏桌宠")?,
        pause: item("pause-input", "暂停键鼠响应")?,
        click_through: item("click-through", "开启鼠标穿透")?,
    };
    let menu = MenuBuilder::new(app)
        .text("settings", "设置…")
        .separator()
        .items(&[&items.visibility, &items.pause, &items.click_through])
        .text("reset-position", "重置位置")
        .separator()
        .text("quit", "退出")
        .build()?;
    #[cfg(target_os = "linux")]
    let _ = app.state::<Desktop>().context_menu.set(menu.clone());
    tray.set_menu(Some(menu))?;
    let _ = app.state::<Desktop>().tray_items.set(items);
    tray.on_menu_event(handle_menu_event);
    Ok(())
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn handle_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    let desktop = app.state::<Desktop>();
    let action = match event.id().as_ref() {
        "settings" => MenuAction::Settings,
        "visibility" if desktop.visible.load(Ordering::Relaxed) => MenuAction::Hide,
        "visibility" => MenuAction::Show,
        "pause-input" if desktop.paused.load(Ordering::Relaxed) => MenuAction::Resume,
        "pause-input" => MenuAction::Pause,
        "click-through" if desktop.click_through.load(Ordering::Relaxed) => {
            MenuAction::DisablePassThrough
        }
        "click-through" => MenuAction::EnablePassThrough,
        "reset-position" => MenuAction::Reset,
        "quit" => MenuAction::Quit,
        _ => return,
    };
    if let Err(error) = run_menu_action(app, action) {
        eprintln!("failed to apply menu action: {error}");
    }
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn set_visible(window: &WebviewWindow, desktop: &Desktop, visible: bool) -> tauri::Result<()> {
    if visible {
        window.show()?;
    } else {
        window.hide()?;
    }
    desktop.visible.store(visible, Ordering::Relaxed);
    let _ = window.emit("pet-input-enabled", desktop.input_enabled());
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    if let Some(items) = desktop.tray_items.get() {
        items.visibility.set_text(if visible {
            "隐藏桌宠"
        } else {
            "显示桌宠"
        })?;
    }
    Ok(())
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MenuAction {
    Settings,
    Hide,
    Show,
    Pause,
    Resume,
    EnablePassThrough,
    DisablePassThrough,
    Reset,
    Quit,
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn run_menu_action(app: &AppHandle, action: MenuAction) -> Result<(), String> {
    if matches!(action, MenuAction::Quit) {
        static EXITING: AtomicBool = AtomicBool::new(false);
        if !EXITING.swap(true, Ordering::Relaxed) {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.emit("pet-exit", ());
            }
            if let Some(remote) = app.get_webview_window("pet-remote") {
                let _ = remote.emit("pet-exit", ());
            }
            let handle = app.clone();
            async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(2850)).await;
                if let Some(remote) = handle.get_webview_window("pet-remote") {
                    let _ = remote.hide();
                }
                handle.exit(0);
            });
        }
        return Ok(());
    }
    let window = app.get_webview_window("main").ok_or("找不到桌宠窗口")?;
    let desktop = app.state::<Desktop>();
    let apply = || -> tauri::Result<()> {
        match action {
            MenuAction::Settings => {
                let app = app.clone();
                async_runtime::spawn(async move {
                    if let Err(error) = open_pet_settings(app).await {
                        eprintln!("打开设置失败: {error}");
                    }
                });
            }
            MenuAction::Hide | MenuAction::Show => {
                set_visible(&window, &desktop, matches!(action, MenuAction::Show))?;
                let _ = update_remote_window_visibility(app);
            }
            MenuAction::Pause | MenuAction::Resume => {
                let paused = matches!(action, MenuAction::Pause);
                desktop.paused.store(paused, Ordering::Relaxed);
                let _ = window.emit("pet-input-enabled", desktop.input_enabled());
                #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
                if let Some(items) = desktop.tray_items.get() {
                    items.pause.set_text(if paused {
                        "恢复键鼠响应"
                    } else {
                        "暂停键鼠响应"
                    })?;
                }
            }
            MenuAction::EnablePassThrough | MenuAction::DisablePassThrough => {
                let enabled = matches!(action, MenuAction::EnablePassThrough);
                window.set_ignore_cursor_events(enabled)?;
                desktop.click_through.store(enabled, Ordering::Relaxed);
                #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
                if let Some(items) = desktop.tray_items.get() {
                    items.click_through.set_text(if enabled {
                        "关闭鼠标穿透"
                    } else {
                        "开启鼠标穿透"
                    })?;
                }
            }
            MenuAction::Reset => {
                let scale = desktop.file.lock().unwrap().saved.preferences.scale;
                reset_position(&window, desktop.size(scale))?;
                desktop.file.lock().unwrap().saved.remote_position = None;
                set_visible(&window, &desktop, true)?;
                let _ = update_remote_window_visibility(app);
            }
            MenuAction::Quit => unreachable!(),
        }
        Ok(())
    };
    apply().map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "macos"))]
#[tauri::command]
pub fn open_pet_menu(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从桌宠打开菜单".into());
    }
    let menu = window
        .get_webview_window("pet-menu")
        .ok_or("找不到桌宠菜单")?;
    let place = || -> tauri::Result<()> {
        use tauri::LogicalPosition;
        let scale = window.scale_factor()?;
        let origin = window.inner_position()?.to_logical::<f64>(scale);
        let anchor = LogicalPosition::new(origin.x + x, origin.y + y);

        // Windows locates monitors in physical pixels; CoreGraphics uses screen points.
        #[cfg(windows)]
        let point = anchor.to_physical::<f64>(scale);
        #[cfg(target_os = "macos")]
        let point = anchor;

        let mut left = point.x;
        let mut top = point.y;
        if let Some(monitor) = window
            .monitor_from_point(left, top)?
            .or(window.current_monitor()?)
        {
            let config = window
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "pet-menu")
                .unwrap();
            let area = monitor.work_area();
            let dpi = monitor.scale_factor();
            #[cfg(windows)]
            let (start, span, size) = (
                area.position.cast::<f64>(),
                area.size.cast::<f64>(),
                LogicalSize::new(config.width, config.height).to_physical::<f64>(dpi),
            );
            #[cfg(target_os = "macos")]
            let (start, span, size) = (
                area.position.to_logical::<f64>(dpi),
                area.size.to_logical::<f64>(dpi),
                LogicalSize::new(config.width, config.height),
            );
            left = fit_menu_axis(left, size.width, start.x, span.width);
            top = fit_menu_axis(top, size.height, start.y, span.height);
        }
        #[cfg(windows)]
        menu.set_position(PhysicalPosition::new(
            left.round() as i32,
            top.round() as i32,
        ))?;
        #[cfg(target_os = "macos")]
        menu.set_position(LogicalPosition::new(left, top))?;
        menu.show()?;
        menu.set_focus()
    };
    place().map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "macos"))]
fn fit_menu_axis(anchor: f64, size: f64, start: f64, span: f64) -> f64 {
    let end = start + span;
    let origin = if anchor + size > end {
        anchor - size
    } else {
        anchor
    };
    origin.clamp(start, (end - size).max(start))
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
#[tauri::command]
pub async fn open_pet_menu(app: AppHandle) -> Result<(), String> {
    open_pet_settings(app).await
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn open_pet_menu(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请从桌宠打开菜单".into());
    }
    let desktop = window.state::<Desktop>();
    // Retain the GTK menu in application state after this command returns.
    // Sharing it with the tray also keeps toggle labels consistent.
    let menu = desktop.context_menu.get().ok_or("找不到桌宠菜单")?;
    window
        .popup_menu_at(menu, tauri::LogicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[tauri::command]
pub fn pet_menu_paused(desktop: State<'_, Desktop>) -> bool {
    desktop.paused.load(Ordering::Relaxed)
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[tauri::command]
pub fn close_pet_menu(window: WebviewWindow, action: Option<MenuAction>) -> Result<(), String> {
    if window.label() != "pet-menu" {
        return Err("请从桌宠菜单操作".into());
    }
    window.hide().map_err(|e| e.to_string())?;
    if let Some(action) = action {
        run_menu_action(window.app_handle(), action)?;
    }
    Ok(())
}
