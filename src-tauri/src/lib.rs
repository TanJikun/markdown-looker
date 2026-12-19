mod grammar;

use std::collections::HashMap;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, FilePath};
use std::process::Command;

#[derive(Serialize)]
struct FileData {
    path: String,
    content: String,
}

// ==================== 配置（config.json，与 exe 同目录） ====================
#[derive(Serialize, Deserialize, Clone)]
pub struct AppConfig {
    #[serde(default = "default_theme")]
    pub theme: String,
    // 强调色：六位十六进制色值（#rrggbb）；空串 = 默认蓝（跟随主题深浅）
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default = "default_settings_window_ratio")]
    pub settings_window_ratio: f64,

    // === 视图模式 ===
    #[serde(default = "default_view_mode")]
    pub view_mode: String, // "split" | "preview" | "source"

    // === 插入图片行为 ===
    #[serde(default = "default_insert_mode")]
    pub insert_image_mode: String, // "local" | "cloud"

    // 本地配置
    #[serde(default = "default_local_save_mode")]
    pub local_image_save_mode: String, // "fixed" | "same_dir" | "sub_dir"
    #[serde(default)]
    pub local_fixed_dir: String,       // 当 save_mode == "fixed" 时使用
    #[serde(default = "default_local_sub_dir_mode")]
    pub local_sub_dir_mode: String,    // "shared"(.image) | "independent"(同名文件夹)

    // 云端配置
    #[serde(default = "default_cloud_provider")]
    pub cloud_provider: String,        // 目前仅 "picnexus"
    #[serde(default)]
    pub picnexus_path: Option<String>, // PicNexus 位置
    #[serde(default)]
    pub picnexus_bed: String,          // PicNexus 支持的图床（命令行参数）

    // 快捷键映射：动作 id → 规范化的 code 串（空串表示未绑定）
    #[serde(default)]
    pub shortcuts: HashMap<String, String>,

    // 日志详细程度："concise" | "normal" | "verbose"
    #[serde(default = "default_log_level")]
    pub log_level: String,

    // 日志清理："count" | "size" | "unlimited"
    #[serde(default = "default_log_cleanup_mode")]
    pub log_cleanup_mode: String,
    #[serde(default = "default_log_max_count")]
    pub log_max_count: u32,
    #[serde(default = "default_log_max_size_mb")]
    pub log_max_size_mb: u64,
}

fn default_theme() -> String { "system".to_string() }
fn default_accent_color() -> String { String::new() }
fn default_settings_window_ratio() -> f64 { 0.8 }
fn default_view_mode() -> String { "split".to_string() }
fn default_insert_mode() -> String { "local".to_string() }
fn default_local_save_mode() -> String { "same_dir".to_string() }
fn default_local_sub_dir_mode() -> String { "shared".to_string() }
fn default_cloud_provider() -> String { "picnexus".to_string() }
fn default_log_level() -> String { "normal".to_string() }
fn default_log_cleanup_mode() -> String { "count".to_string() }
fn default_log_max_count() -> u32 { 10 }
fn default_log_max_size_mb() -> u64 { 50 }

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            accent_color: default_accent_color(),
            settings_window_ratio: default_settings_window_ratio(),
            view_mode: default_view_mode(),
            insert_image_mode: default_insert_mode(),
            local_image_save_mode: default_local_save_mode(),
            local_fixed_dir: "".to_string(),
            local_sub_dir_mode: default_local_sub_dir_mode(),
            cloud_provider: default_cloud_provider(),
            picnexus_path: None,
            picnexus_bed: "".to_string(),
            shortcuts: HashMap::new(),
            log_level: default_log_level(),
            log_cleanup_mode: default_log_cleanup_mode(),
            log_max_count: default_log_max_count(),
            log_max_size_mb: default_log_max_size_mb(),
        }
    }
}

/// 可写数据目录：Windows 绿色单 exe 保持 exe 同目录（既有行为）；
/// macOS/Linux 的安装位置（.app 容器 / AppImage 挂载点 / /usr/bin）只读，用用户数据目录。
fn writable_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if cfg!(target_os = "windows") {
        let exe = env::current_exe().map_err(|e| format!("无法获取程序路径: {}", e))?;
        let dir = exe.parent().ok_or_else(|| "无法获取程序所在目录".to_string())?;
        Ok(dir.to_path_buf())
    } else {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {}", e))?;
        Ok(dir)
    }
}

fn get_config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(writable_data_dir(app)?.join("config.json"))
}

fn read_app_config(app: &tauri::AppHandle) -> AppConfig {
    let Ok(path) = get_config_path(app) else {
        return AppConfig::default();
    };
    if !path.exists() {
        return AppConfig::default();
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default()
}

#[tauri::command]
fn load_config(app: tauri::AppHandle) -> Result<AppConfig, String> {
    let path = get_config_path(&app)?;
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let content = fs::read_to_string(&path).map_err(|e| format!("读取配置失败: {}", e))?;
    serde_json::from_str(&content).map_err(|e| format!("解析配置失败: {}", e))
}

#[tauri::command]
fn save_config(app: tauri::AppHandle, config: AppConfig) -> Result<(), String> {
    let path = get_config_path(&app)?;
    let content =
        serde_json::to_string_pretty(&config).map_err(|e| format!("序列化配置失败: {}", e))?;
    fs::write(&path, content).map_err(|e| format!("写入配置失败: {}", e))
}

// ==================== PicNexus 路径与通用文件夹检测 ====================

/// 把用户输入或环境变量里的值，解析成真实的 PicNexus 可执行文件路径。
/// Windows 认 PicNexus.exe；macOS/Linux 认无扩展名的 picnexus。
fn resolve_picnexus_path(raw: &str) -> Option<String> {
    let p = Path::new(raw.trim());
    if !p.exists() {
        return None;
    }

    if p.is_file() {
        let is_executable = if cfg!(windows) {
            p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("exe"))
                .unwrap_or(false)
        } else {
            // Unix 上可执行文件通常无扩展名，执行失败由 Command::new 自然报错
            true
        };
        return if is_executable {
            Some(p.to_string_lossy().to_string())
        } else {
            None
        };
    }

    if p.is_dir() {
        let want = if cfg!(windows) { "picnexus.exe" } else { "picnexus" };
        if let Ok(entries) = fs::read_dir(p) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.eq_ignore_ascii_case(want) {
                        return Some(path.to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    None
}

#[tauri::command]
fn detect_picnexus_path() -> Option<String> {
    let path_var = env::var("PATH").ok()?;
    let separator = if cfg!(windows) { ';' } else { ':' };

    for dir in path_var.split(separator) {
        if dir.trim().is_empty() {
            continue;
        }
        if let Some(found) = resolve_picnexus_path(dir) {
            return Some(found);
        }
    }
    None
}

#[tauri::command]
fn validate_picnexus_path(path: String) -> Option<String> {
    resolve_picnexus_path(&path)
}

#[tauri::command]
fn pick_picnexus_path(app: tauri::AppHandle) -> Option<String> {
    let folder = app.dialog().file().blocking_pick_folder();
    if let Some(fp) = folder {
        let path_str = file_path_to_string(fp);
        return resolve_picnexus_path(&path_str);
    }
    None
}

#[tauri::command]
fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    let folder = app.dialog().file().blocking_pick_folder();
    folder.map(file_path_to_string)
}

// ==================== 日志（logs/ 目录，与 exe 同目录） ====================
struct LogState(Mutex<Option<PathBuf>>);

fn log_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = writable_data_dir(app)?.join("logs");
    fs::create_dir_all(&dir).map_err(|e| format!("创建日志目录失败: {}", e))?;
    Ok(dir)
}

fn create_new_log(dir: &PathBuf) -> Result<PathBuf, String> {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("获取时间失败: {}", e))?
        .as_millis();
    let path = dir.join(format!("app_{}.log", now_ms));
    let header = format!(
        "=== Markdown Looker Log ===\nCreated: {}\n\n",
        now_ms
    );
    fs::write(&path, header).map_err(|e| format!("创建日志文件失败: {}", e))?;
    Ok(path)
}

// 纯函数：给定 .log 文件（按文件名升序，即创建顺序）与清理策略，返回应删除的路径。
// count 模式：数量超过 max_count 时删最早的；size 模式：总大小超过 max_size_mb 时从最早开始删。
fn select_logs_to_remove(
    mut entries: Vec<(PathBuf, u64)>,
    mode: &str,
    max_count: u32,
    max_size_mb: u64,
) -> Vec<PathBuf> {
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    match mode {
        "count" => {
            let max = (max_count as usize).max(1);
            if entries.len() <= max {
                return Vec::new();
            }
            let to_remove = entries.len() - max;
            entries.into_iter().take(to_remove).map(|(p, _)| p).collect()
        }
        "size" => {
            let max_bytes = max_size_mb.max(1).saturating_mul(1024 * 1024);
            let mut total: u64 = entries.iter().map(|(_, s)| *s).sum();
            let mut removed = Vec::new();
            for (path, size) in entries {
                if total <= max_bytes {
                    break;
                }
                total -= size;
                removed.push(path);
            }
            removed
        }
        _ => Vec::new(), // "unlimited" 及未知值：不清理
    }
}

fn cleanup_old_logs(dir: &PathBuf, cfg: &AppConfig) {
    let entries: Vec<(PathBuf, u64)> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .map(|e| {
                let path = e.path();
                let size = e.metadata().map(|m| m.len()).unwrap_or(0);
                (path, size)
            })
            .filter(|(p, _)| p.extension().map_or(false, |x| x == "log"))
            .collect(),
        Err(_) => return,
    };

    for path in select_logs_to_remove(entries, &cfg.log_cleanup_mode, cfg.log_max_count, cfg.log_max_size_mb) {
        let _ = fs::remove_file(path);
    }
}

fn init_log(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = log_dir(app)?;
    let log_path = create_new_log(&dir)?;
    cleanup_old_logs(&dir, &read_app_config(app));
    Ok(log_path)
}

#[tauri::command]
fn append_log(message: String, state: tauri::State<LogState>) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| format!("锁失败: {}", e))?;
    if let Some(path) = guard.as_ref() {
        let mut file = OpenOptions::new()
            .append(true)
            .create(true)
            .open(path)
            .map_err(|e| format!("打开日志失败: {}", e))?;
        writeln!(file, "{}", message).map_err(|e| format!("写日志失败: {}", e))?;
    }
    Ok(())
}

// 打开日志目录（资源管理器/Finder）
#[tauri::command]
fn open_log_dir(app: tauri::AppHandle) -> Result<(), String> {
    let dir = log_dir(&app)?;
    #[cfg(target_os = "windows")]
    let res = Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let res = Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = Command::new("xdg-open").arg(&dir).spawn();
    res.map(|_| ()).map_err(|e| format!("打开日志目录失败: {}", e))
}

// 立即按当前配置清理一次日志（设置修改后调用）
#[tauri::command]
fn cleanup_logs(app: tauri::AppHandle) -> Result<(), String> {
    let dir = log_dir(&app)?;
    cleanup_old_logs(&dir, &read_app_config(&app));
    Ok(())
}

// ==================== 文件读写 ====================
#[tauri::command]
fn get_initial_file() -> Option<FileData> {
    let args: Vec<String> = env::args().collect();
    if args.len() > 1 {
        let path = &args[1];
        if path.ends_with(".md") || path.ends_with(".markdown") || path.ends_with(".txt") {
            if let Ok(content) = fs::read_to_string(path) {
                return Some(FileData { path: path.clone(), content });
            }
        }
    }
    None
}

#[tauri::command]
fn read_file(path: String) -> Result<FileData, String> {
    match fs::read_to_string(&path) {
        Ok(content) => Ok(FileData { path, content }),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| e.to_string())
}

fn file_path_to_string(file_path: FilePath) -> String {
    match file_path {
        FilePath::Path(p) => p.to_string_lossy().to_string(),
        FilePath::Url(u) => u.to_string(),
    }
}

#[tauri::command]
async fn open_dialog(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let file_path = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown", "txt"])
        .blocking_pick_file();

    Ok(file_path.map(file_path_to_string))
}

#[tauri::command]
async fn save_dialog(
    app: tauri::AppHandle,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown"]);

    if let Some(name) = default_name {
        dialog = dialog.set_file_name(name);
    }

    let file_path = dialog.blocking_save_file();
    Ok(file_path.map(file_path_to_string))
}

#[tauri::command]
async fn save_html_dialog(
    app: tauri::AppHandle,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("HTML", &["html", "htm"]);

    if let Some(name) = default_name {
        dialog = dialog.set_file_name(name);
    }

    let file_path = dialog.blocking_save_file();
    Ok(file_path.map(file_path_to_string))
}

#[tauri::command]
async fn save_word_dialog(
    app: tauri::AppHandle,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("Word 文档", &["docx"]);

    if let Some(name) = default_name {
        dialog = dialog.set_file_name(name);
    }

    let file_path = dialog.blocking_save_file();
    Ok(file_path.map(file_path_to_string))
}

#[tauri::command]
async fn save_pdf_dialog(
    app: tauri::AppHandle,
    default_name: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("PDF", &["pdf"]);

    if let Some(name) = default_name {
        dialog = dialog.set_file_name(name);
    }

    let file_path = dialog.blocking_save_file();
    Ok(file_path.map(file_path_to_string))
}

/// PDF 是二进制，前端以 base64 传回后写盘。
#[tauri::command]
fn save_file_base64(path: String, data: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| format!("base64 解码失败: {}", e))?;
    fs::write(&path, bytes).map_err(|e| e.to_string())
}

// ==================== 入口 ====================
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if argv.len() > 1 {
                let path = &argv[1];
                if path.ends_with(".md") || path.ends_with(".markdown") || path.ends_with(".txt") {
                    let _ = app.emit("new-file-opened", path.clone());
                }
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                // 此时本进程不是前台进程，Windows 会拒绝 SetForegroundWindow；
                // 先短暂置顶再取消，绕过前台锁定把窗口强制提到最上面
                let _ = window.set_always_on_top(true);
                let _ = window.set_focus();
                let _ = window.set_always_on_top(false);
            }
        }))
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                // set_icon 仅 Windows/Linux 支持，macOS 返回 Err，故按平台门控
                if !cfg!(target_os = "macos") {
                    if let Some(icon) = app.default_window_icon() {
                        let _ = window.set_icon(icon.clone());
                    }
                }
            }

            // macOS/Linux：安装位置只读，额外语言的 langs/ 放用户数据目录，启动时确保存在
            if !cfg!(target_os = "windows") {
                if let Ok(dir) = app.path().app_data_dir() {
                    if let Err(e) = fs::create_dir_all(dir.join("langs")) {
                        eprintln!("[grammar] 创建 langs 目录失败: {}", e);
                    }
                }
            }

            match init_log(app.handle()) {
                Ok(path) => {
                    eprintln!("[log] 日志文件: {}", path.display());
                    app.manage(LogState(Mutex::new(Some(path))));
                }
                Err(e) => {
                    eprintln!("[log] 初始化日志失败: {}", e);
                    app.manage(LogState(Mutex::new(None)));
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_file,
            read_file,
            save_file,
            open_dialog,
            save_dialog,
            save_html_dialog,
            save_word_dialog,
            save_pdf_dialog,
            save_file_base64,
            load_config,
            save_config,
            append_log,
            open_log_dir,
            cleanup_logs,
            grammar::read_lang_grammar,
            detect_picnexus_path,
            validate_picnexus_path,
            pick_picnexus_path,
            pick_folder,
            save_or_upload_image,
            exit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            // Cmd+Q / 菜单退出（code 为 None 的用户退出）：拦截后交给前端未保存确认流程。
            // code = Some(_) 来自 exit_app 的 app.exit(0)，放行。
            tauri::RunEvent::ExitRequested { code: None, api, .. } => {
                // 仅当主窗口仍存在（macOS Cmd+Q / 菜单退出）时才拦截；
                // 窗口已销毁（Windows/Linux 点 X 后前端已确认并 destroy）时必须放行，
                // 否则 prevent_exit 会留下无窗口的僵尸进程，且 emit 无处可送，
                // 下次启动被单实例插件转发给僵尸进程，表现为软件无法再次打开。
                if let Some(window) = app.get_webview_window("main") {
                    api.prevent_exit();
                    let _ = window.emit("app-exit-requested", ());
                }
            }
            // macOS：Finder 双击文件 / 拖到 Dock 图标。argv 为空，只能走这里。
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                if let Some(window) = app.get_webview_window("main") {
                    for url in urls {
                        let Ok(path) = url.to_file_path() else { continue };
                        let p = path.to_string_lossy().to_string();
                        if p.ends_with(".md") || p.ends_with(".markdown") || p.ends_with(".txt") {
                            let _ = window.emit("new-file-opened", p);
                        }
                    }
                }
            }
            _ => {}
        });
}

/// 前端确认未保存标签后调用，真正退出应用。
#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

// ==================== 图片保存与上传 ====================

#[tauri::command]
async fn save_or_upload_image(
    config: AppConfig,
    md_path: Option<String>,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    if config.insert_image_mode == "cloud" {
        // --- 云端上传逻辑 (PicNexus) ---
        let picnexus_exe = config.picnexus_path.ok_or("未配置 PicNexus 路径")?;

        // 1. 保存到临时文件
        let mut temp_path = std::env::temp_dir();
        temp_path.push(&file_name);
        fs::write(&temp_path, &bytes).map_err(|e| format!("写入临时文件失败: {}", e))?;

        // 2. PicNexus CLI 语法：picnexus --service <bed> <file>
        let mut cmd = Command::new(&picnexus_exe);
        if !config.picnexus_bed.trim().is_empty() {
            cmd.arg("--service").arg(config.picnexus_bed.trim());
        }
        cmd.arg(temp_path.to_str().unwrap());

        let output = cmd.output().map_err(|e| format!("运行 PicNexus 失败: {}", e))?;

        let _ = fs::remove_file(&temp_path); // 清理临时文件

        if output.status.success() {
            let url = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if url.is_empty() {
                return Err("PicNexus 返回了空链接".into());
            }
            return Ok(url);
        } else {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("上传失败: {}", err));
        }
    } else {
        // --- 本地保存逻辑 ---
        let md_path_obj = match md_path {
            Some(p) if !p.is_empty() => PathBuf::from(p),
            _ => return Err("文件尚未保存，请先保存 Markdown 文件。".into()),
        };
        let md_dir = md_path_obj.parent().ok_or("无法获取当前文件所在目录")?;
        let md_stem = md_path_obj.file_stem().unwrap_or_default().to_string_lossy();

        let target_dir = match config.local_image_save_mode.as_str() {
            "fixed" => {
                if config.local_fixed_dir.is_empty() {
                    return Err("未设置固定保存位置".into());
                }
                PathBuf::from(&config.local_fixed_dir)
            }
            "same_dir" => md_dir.to_path_buf(),
            "sub_dir" => {
                if config.local_sub_dir_mode == "shared" {
                    md_dir.join(".image")
                } else {
                    md_dir.join(format!("{}.image", md_stem))
                }
            }
            _ => md_dir.to_path_buf(),
        };

        fs::create_dir_all(&target_dir).map_err(|e| format!("创建目录失败: {}", e))?;
        let target_path = target_dir.join(&file_name);
        fs::write(&target_path, bytes).map_err(|e| format!("保存图片失败: {}", e))?;

        let relative_path = if config.local_image_save_mode == "fixed" {
            target_path.to_string_lossy().to_string()
        } else {
            let rel = pathdiff::diff_paths(&target_path, md_dir)
                .unwrap_or_else(|| target_path.clone());
            rel.to_string_lossy().replace("\\", "/")
        };

        Ok(relative_path)
    }
}

// ==================== 日志清理决策自检 ====================
#[cfg(test)]
mod tests {
    use super::select_logs_to_remove;
    use std::path::PathBuf;

    fn mk(name: &str, size: u64) -> (PathBuf, u64) {
        (PathBuf::from(name), size)
    }

    // 文件名含毫秒时间戳，字典序即创建顺序
    fn names(list: Vec<PathBuf>) -> Vec<String> {
        list.iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect()
    }

    #[test]
    fn count_mode_keeps_latest() {
        let logs = vec![
            mk("app_1.log", 10),
            mk("app_2.log", 10),
            mk("app_3.log", 10),
            mk("app_4.log", 10),
        ];
        let removed = select_logs_to_remove(logs.clone(), "count", 2, 0);
        assert_eq!(names(removed), vec!["app_1.log", "app_2.log"]);

        // 未超限不动
        assert!(select_logs_to_remove(logs, "count", 4, 0).is_empty());
    }

    #[test]
    fn count_mode_floor_is_one() {
        let logs = vec![mk("app_1.log", 10), mk("app_2.log", 10)];
        // max_count 传 0 时至少保留 1 个，删到只剩最新
        let removed = select_logs_to_remove(logs, "count", 0, 0);
        assert_eq!(names(removed), vec!["app_1.log"]);
    }

    #[test]
    fn size_mode_removes_oldest_until_fit() {
        let logs = vec![
            mk("app_1.log", 3 * 1024 * 1024),
            mk("app_2.log", 3 * 1024 * 1024),
            mk("app_3.log", 1 * 1024 * 1024),
        ];
        // 上限 5MB：删最早的 app_1 后剩 4MB <= 5MB，停止
        let removed = select_logs_to_remove(logs.clone(), "size", 0, 5);
        assert_eq!(names(removed), vec!["app_1.log"]);

        // 上限 2MB：删到只剩最新的 app_3（1MB）才满足
        let removed = select_logs_to_remove(logs, "size", 0, 2);
        assert_eq!(names(removed), vec!["app_1.log", "app_2.log"]);
    }

    #[test]
    fn size_mode_within_limit_keeps_all() {
        let logs = vec![mk("app_1.log", 1024), mk("app_2.log", 1024)];
        assert!(select_logs_to_remove(logs, "size", 0, 50).is_empty());
    }

    #[test]
    fn unlimited_and_unknown_never_remove() {
        let logs = vec![mk("app_1.log", 999), mk("app_2.log", 999)];
        assert!(select_logs_to_remove(logs.clone(), "unlimited", 1, 1).is_empty());
        assert!(select_logs_to_remove(logs, "garbage", 1, 1).is_empty());
    }
}