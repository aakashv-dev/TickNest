use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

pub const STORE_VERSION: u32 = 2;
pub const DEFAULT_RETENTION_DAYS: u32 = 30;
pub const MIN_RETENTION_DAYS: u32 = 1;
pub const MAX_RETENTION_DAYS: u32 = 3650;
pub const MAX_TITLE_CHARS: usize = 10_000;
pub const MAX_TITLE_HTML_CHARS: usize = 40_000;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

static STORE_WRITE_LOCK: Mutex<()> = Mutex::new(());
static STORE_TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);
static LAST_RECOVERY: Mutex<Option<String>> = Mutex::new(None);

fn record_recovery(path: &Path) {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("tasks.corrupt.json")
        .to_string();

    if let Ok(mut slot) = LAST_RECOVERY.lock() {
        *slot = Some(name);
    }
}

pub fn take_recovery_notice() -> Option<String> {
    LAST_RECOVERY
        .lock()
        .ok()
        .and_then(|mut slot| slot.take())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub title: String,
    #[serde(rename = "titleHtml", default, skip_serializing_if = "Option::is_none")]
    pub title_html: Option<String>,
    #[serde(rename = "createdAt", default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<i64>,
    #[serde(rename = "completedAt", default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<i64>,
}

impl Task {
    pub fn is_completed(&self) -> bool {
        self.completed_at.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    #[serde(
        rename = "historyRetentionDays",
        default = "default_retention_days"
    )]
    pub history_retention_days: u32,
}

fn default_retention_days() -> u32 {
    DEFAULT_RETENTION_DAYS
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            history_retention_days: DEFAULT_RETENTION_DAYS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoreFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub tasks: Vec<Task>,
}

fn default_version() -> u32 {
    STORE_VERSION
}

impl Default for StoreFile {
    fn default() -> Self {
        Self {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: Vec::new(),
        }
    }
}

#[derive(Debug, Deserialize)]
struct LegacyTask {
    title: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Compat {
    Current(StoreFile),
    Legacy(Vec<LegacyTask>),
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn clamp_retention_days(days: u32) -> u32 {
    days.clamp(MIN_RETENTION_DAYS, MAX_RETENTION_DAYS)
}

fn normalize_title(title: &str, title_html: Option<&str>) -> Option<(String, Option<String>)> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return None;
    }

    let truncated = trimmed.chars().count() > MAX_TITLE_CHARS;
    let title: String = trimmed.chars().take(MAX_TITLE_CHARS).collect();

    let title_html = if truncated {
        None
    } else {
        title_html
            .map(str::trim)
            .filter(|html| !html.is_empty())
            .map(|html| html.chars().take(MAX_TITLE_HTML_CHARS).collect())
    };

    Some((title, title_html))
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn legacy_tasks_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve legacy app data directory: {e}"))?;

    Ok(app_data_dir.join("tasks.json"))
}

pub fn tasks_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let home_dir = app
        .path()
        .home_dir()
        .map_err(|e| format!("Failed to resolve home directory: {e}"))?;

    let data_dir = home_dir.join("TickNest");
    fs::create_dir_all(&data_dir).map_err(|e| {
        format!(
            "Failed to create data directory at {}: {e}",
            data_dir.display()
        )
    })?;

    let path = data_dir.join("tasks.json");

    // Migrate the old AppData location to the shared user-profile location.
    // The new path is outside MSIX AppData virtualization, so the Store and
    // portable builds read and write the same task file.
    if !path.exists() {
        if let Ok(legacy_path) = legacy_tasks_file_path(app) {
            if legacy_path.exists() {
                let _ = fs::copy(&legacy_path, &path);
            }
        }
    }

    Ok(path)
}

fn write_json_atomic(path: &Path, json: &str) -> Result<(), String> {
    let _guard = STORE_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("tasks.json");
    let unique = STORE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp_path = path.with_file_name(format!(
        ".{file_name}.{}.{}.tmp",
        std::process::id(),
        unique
    ));

    let write_result = (|| -> Result<(), String> {
        let mut temp_file = fs::File::create(&temp_path).map_err(|e| {
            format!(
                "Failed to create temp tasks file at {}: {e}",
                temp_path.display()
            )
        })?;
        temp_file.write_all(json.as_bytes()).map_err(|e| {
            format!(
                "Failed to write temp tasks file at {}: {e}",
                temp_path.display()
            )
        })?;
        temp_file.sync_all().map_err(|e| {
            format!(
                "Failed to flush temp tasks file at {}: {e}",
                temp_path.display()
            )
        })?;

        // `fs::rename` atomically replaces the destination on Windows and Unix.
        fs::rename(&temp_path, path).map_err(|e| {
            format!(
                "Failed to replace tasks file from {} to {}: {e}",
                temp_path.display(),
                path.display()
            )
        })
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }

    write_result
}

pub fn save_to_path(path: &Path, store: &StoreFile) -> Result<(), String> {
    let json = serde_json::to_string_pretty(store)
        .map_err(|e| format!("Failed to serialize tasks: {e}"))?;
    write_json_atomic(path, &json)
}

pub fn save(app: &tauri::AppHandle, store: &StoreFile) -> Result<(), String> {
    let path = tasks_file_path(app)?;
    save_to_path(&path, store)
}

fn normalize(store: &mut StoreFile) {
    store.version = STORE_VERSION;
    store.settings.history_retention_days =
        clamp_retention_days(store.settings.history_retention_days);

    let mut seen = HashSet::new();
    for task in &mut store.tasks {
        if task.id.trim().is_empty() || !seen.insert(task.id.clone()) {
            task.id = new_id();
            seen.insert(task.id.clone());
        }
        if task.created_at == Some(0) {
            task.created_at = None;
        }
        if task.completed_at == Some(0) {
            task.completed_at = None;
        }
    }
}

pub fn parse_and_upgrade(content: &str) -> Result<(StoreFile, bool), String> {
    let content = content.trim_start_matches('\u{feff}');

    if content.trim().is_empty() {
        return Ok((StoreFile::default(), true));
    }

    match serde_json::from_str::<Compat>(content) {
        Ok(Compat::Current(mut store)) => {
            let was_current = store.version == STORE_VERSION;
            normalize(&mut store);
            Ok((store, !was_current))
        }
        Ok(Compat::Legacy(tasks)) => {
            let store = StoreFile {
                version: STORE_VERSION,
                settings: Settings::default(),
                tasks: tasks
                    .into_iter()
                    .map(|task| Task {
                        id: new_id(),
                        title: task.title,
                        title_html: None,
                        created_at: None,
                        completed_at: None,
                    })
                    .collect(),
            };
            Ok((store, true))
        }
        Err(error) => Err(format!("Invalid tasks.json format: {error}")),
    }
}

fn migrate_file(path: &Path) -> bool {
    let backup = path.with_file_name("tasks.v1.bak");
    if backup.exists() {
        return false;
    }
    fs::copy(path, &backup).is_ok()
}

fn quarantine(path: &Path, now: i64) -> Option<PathBuf> {
    let unique = STORE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let target = path.with_file_name(format!("tasks.corrupt-{now}-{unique}.json"));
    fs::rename(path, &target).ok().map(|_| target)
}

pub fn load(app: &tauri::AppHandle) -> Result<StoreFile, String> {
    let path = tasks_file_path(app)?;

    if !path.exists() {
        let store = StoreFile::default();
        save_to_path(&path, &store)?;
        return Ok(store);
    }

    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read tasks file at {}: {e}", path.display()))?;

    match parse_and_upgrade(&content) {
        Ok((store, upgraded)) => {
            if upgraded {
                if store.tasks.iter().any(|task| task.created_at.is_none()) {
                    migrate_file(&path);
                }
                save_to_path(&path, &store)?;
            }
            Ok(store)
        }
        Err(error) => {
            // Never let a corrupt file trap the user in a broken app. Keep the
            // bad file around so it can be recovered manually.
            if let Some(target) = quarantine(&path, now_ms()) {
                eprintln!(
                    "[TickNest] {error}. Moved unreadable store to {}",
                    target.display()
                );
                record_recovery(&target);
            }
            let store = StoreFile::default();
            save_to_path(&path, &store)?;
            Ok(store)
        }
    }
}

pub fn prune(store: &mut StoreFile, now: i64) -> bool {
    let days = clamp_retention_days(store.settings.history_retention_days) as i64;
    let cutoff = now - days * DAY_MS;
    let before = store.tasks.len();

    store.tasks.retain(|task| match task.completed_at {
        Some(completed_at) => completed_at >= cutoff,
        None => true,
    });

    store.tasks.len() != before
}

pub fn add_task(
    store: &mut StoreFile,
    title: &str,
    title_html: Option<&str>,
    now: i64,
) -> Option<String> {
    let (title, title_html) = normalize_title(title, title_html)?;

    let task = Task {
        id: new_id(),
        title,
        title_html,
        created_at: Some(now),
        completed_at: None,
    };
    let id = task.id.clone();
    store.tasks.insert(0, task);
    Some(id)
}

pub fn complete_task(store: &mut StoreFile, id: &str, now: i64) -> bool {
    let Some(task) = store.tasks.iter_mut().find(|task| task.id == id) else {
        return false;
    };

    if task.is_completed() {
        return false;
    }

    task.completed_at = Some(now);
    true
}

pub fn update_task(
    store: &mut StoreFile,
    id: &str,
    title: &str,
    title_html: Option<&str>,
) -> bool {
    let Some((title, title_html)) = normalize_title(title, title_html) else {
        return false;
    };

    let Some(task) = store.tasks.iter_mut().find(|task| task.id == id) else {
        return false;
    };

    if task.title == title && task.title_html == title_html {
        return false;
    }

    task.title = title;
    task.title_html = title_html;
    true
}

pub fn restore_task(store: &mut StoreFile, id: &str, index: Option<usize>) -> bool {
    let Some(position) = store
        .tasks
        .iter()
        .position(|task| task.id == id && task.is_completed())
    else {
        return false;
    };

    let mut task = store.tasks.remove(position);
    task.completed_at = None;

    let active_count = store.tasks.iter().filter(|task| !task.is_completed()).count();
    let target_index = match index {
        Some(index) => index.min(active_count),
        None => 0,
    };

    let mut seen_active = 0;
    let mut array_position = store.tasks.len();
    for (position, candidate) in store.tasks.iter().enumerate() {
        if candidate.is_completed() {
            continue;
        }
        if seen_active == target_index {
            array_position = position;
            break;
        }
        seen_active += 1;
    }

    store.tasks.insert(array_position, task);
    true
}

pub fn delete_task(store: &mut StoreFile, id: &str) -> bool {
    let before = store.tasks.len();
    store.tasks.retain(|task| task.id != id);
    store.tasks.len() != before
}

pub fn clear_history(store: &mut StoreFile) -> bool {
    let before = store.tasks.len();
    store.tasks.retain(|task| !task.is_completed());
    store.tasks.len() != before
}

pub fn reorder_active(store: &mut StoreFile, ids: &[String]) -> bool {
    let original: Vec<String> = store.tasks.iter().map(|task| task.id.clone()).collect();

    let mut remaining: Vec<Task> = std::mem::take(&mut store.tasks);
    let mut ordered: Vec<Task> = Vec::with_capacity(remaining.len());

    for id in ids {
        if let Some(position) = remaining
            .iter()
            .position(|task| &task.id == id && !task.is_completed())
        {
            ordered.push(remaining.remove(position));
        }
    }

    let leftover_active: Vec<Task> = remaining
        .iter()
        .filter(|task| !task.is_completed())
        .cloned()
        .collect();
    let completed: Vec<Task> = remaining
        .into_iter()
        .filter(|task| task.is_completed())
        .collect();

    ordered.extend(leftover_active);
    ordered.extend(completed);
    store.tasks = ordered;

    store
        .tasks
        .iter()
        .map(|task| &task.id)
        .ne(original.iter())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_task(title: &str) -> Task {
        Task {
            id: String::new(),
            title: title.to_string(),
            title_html: None,
            created_at: None,
            completed_at: None,
        }
    }

    #[test]
    fn upgrades_legacy_flat_array() {
        let content = r#"[{"title":"Alpha"},{"title":"Beta"}]"#;
        let (store, upgraded) = parse_and_upgrade(content).unwrap();

        assert!(upgraded);
        assert_eq!(store.version, STORE_VERSION);
        assert_eq!(store.tasks.len(), 2);
        assert_eq!(store.tasks[0].title, "Alpha");
        assert!(store.tasks.iter().all(|task| !task.id.is_empty()));
        assert_eq!(store.settings.history_retention_days, DEFAULT_RETENTION_DAYS);

        let unique: HashSet<_> = store.tasks.iter().map(|task| task.id.clone()).collect();
        assert_eq!(unique.len(), 2);
    }

    #[test]
    fn upgrades_legacy_file_without_a_false_downgrade() {
        let content = r#"{"version":2,"settings":{"historyRetentionDays":30},"tasks":[]}"#;
        let (store, upgraded) = parse_and_upgrade(content).unwrap();
        assert!(!upgraded);
        assert_eq!(store.version, STORE_VERSION);
    }

    #[test]
    fn prunes_only_expired_completed_tasks() {
        let now = 1_700_000_000_000;
        let day = DAY_MS;
        let mut store = StoreFile {
            version: STORE_VERSION,
            settings: Settings {
                history_retention_days: 7,
            },
            tasks: vec![
                Task {
                    id: "a".into(),
                    title: "active".into(),
                    title_html: None,
                    created_at: Some(now - 30 * day),
                    completed_at: None,
                },
                Task {
                    id: "b".into(),
                    title: "recent".into(),
                    title_html: None,
                    created_at: Some(now - 30 * day),
                    completed_at: Some(now - 2 * day),
                },
                Task {
                    id: "c".into(),
                    title: "old".into(),
                    title_html: None,
                    created_at: Some(now - 40 * day),
                    completed_at: Some(now - 10 * day),
                },
            ],
        };

        assert!(prune(&mut store, now));
        let ids: Vec<_> = store.tasks.iter().map(|task| task.id.as_str()).collect();
        assert_eq!(ids, vec!["a", "b"]);
    }

    #[test]
    fn completes_and_restores_at_the_requested_index() {
        let now = 1_700_000_000_000;
        let mut store = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![legacy_task("one"), legacy_task("two"), legacy_task("three")],
        };
        for (index, task) in store.tasks.iter_mut().enumerate() {
            task.id = format!("id-{index}");
            task.created_at = Some(now);
        }

        assert!(complete_task(&mut store, "id-1", now + 1));
        assert!(store.tasks[1].is_completed());

        assert!(restore_task(&mut store, "id-1", Some(1)));
        assert!(!store.tasks[1].is_completed());
        assert_eq!(
            store
                .tasks
                .iter()
                .filter(|task| !task.is_completed())
                .map(|task| task.title.as_str())
                .collect::<Vec<_>>(),
            vec!["one", "two", "three"]
        );

        assert!(complete_task(&mut store, "id-0", now + 2));
        assert!(restore_task(&mut store, "id-0", None));
        assert_eq!(store.tasks[0].title, "one");
        assert!(!store.tasks[0].is_completed());
    }

    #[test]
    fn deletes_and_clears_history_without_touching_active_tasks() {
        let now = 1_700_000_000_000;
        let mut store = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![legacy_task("active"), legacy_task("done-1"), legacy_task("done-2")],
        };
        store.tasks[0].id = "active".into();
        store.tasks[1].id = "done-1".into();
        store.tasks[1].completed_at = Some(now);
        store.tasks[2].id = "done-2".into();
        store.tasks[2].completed_at = Some(now);

        assert!(delete_task(&mut store, "done-1"));
        assert_eq!(store.tasks.len(), 2);
        assert!(clear_history(&mut store));
        assert_eq!(store.tasks.len(), 1);
        assert_eq!(store.tasks[0].id, "active");
    }

    #[test]
    fn reorders_only_active_tasks() {
        let now = 1_700_000_000_000;
        let mut store = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![legacy_task("one"), legacy_task("two"), legacy_task("done")],
        };
        store.tasks[0].id = "one".into();
        store.tasks[1].id = "two".into();
        store.tasks[2].id = "done".into();
        store.tasks[2].completed_at = Some(now);

        assert!(reorder_active(
            &mut store,
            &["two".to_string(), "one".to_string()]
        ));

        assert_eq!(
            store.tasks.iter().map(|task| task.title.as_str()).collect::<Vec<_>>(),
            vec!["two", "one", "done"]
        );
    }

    #[test]
    fn adds_tasks_with_optional_bold_html() {
        let mut store = StoreFile::default();

        let id = add_task(&mut store, "  hello  ", Some("<strong>hello</strong>"), 1).unwrap();
        assert_eq!(store.tasks[0].title, "hello");
        assert_eq!(
            store.tasks[0].title_html.as_deref(),
            Some("<strong>hello</strong>")
        );
        assert_eq!(store.tasks[0].id, id);

        assert!(add_task(&mut store, "   ", None, 2).is_none());
    }

    #[test]
    fn caps_very_long_titles() {
        let mut store = StoreFile::default();
        let long = "x".repeat(MAX_TITLE_CHARS + 10);

        add_task(&mut store, &long, Some("<strong>x</strong>"), 1).unwrap();

        assert_eq!(store.tasks[0].title.chars().count(), MAX_TITLE_CHARS);
        assert_eq!(store.tasks[0].title_html, None);
    }

    #[test]
    fn updates_task_titles_and_rejects_empty() {
        let now = 1_700_000_000_000;
        let mut store = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![legacy_task("one"), legacy_task("two")],
        };
        store.tasks[0].id = "one".into();
        store.tasks[1].id = "two".into();
        store.tasks[0].created_at = Some(now);

        assert!(update_task(
            &mut store,
            "one",
            "  renamed  ",
            Some("<strong>renamed</strong>")
        ));
        assert_eq!(store.tasks[0].title, "renamed");
        assert_eq!(
            store.tasks[0].title_html.as_deref(),
            Some("<strong>renamed</strong>")
        );

        assert!(!update_task(&mut store, "one", "   ", None));
        assert_eq!(store.tasks[0].title, "renamed");

        assert!(!update_task(&mut store, "missing", "anything", None));
        assert!(!update_task(
            &mut store,
            "one",
            "renamed",
            Some("<strong>renamed</strong>")
        ));

        assert!(update_task(&mut store, "one", "renamed", None));
        assert_eq!(store.tasks[0].title_html, None);
    }

    #[test]
    fn tolerates_a_utf8_bom() {
        let content = "\u{feff}[{\"title\":\"Alpha\"}]";
        let (store, upgraded) = parse_and_upgrade(content).unwrap();

        assert!(upgraded);
        assert_eq!(store.tasks.len(), 1);
        assert_eq!(store.tasks[0].title, "Alpha");
    }

    #[test]
    fn replaces_tasks_file_atomically() {
        let dir = std::env::temp_dir().join(format!("ticknest-store-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tasks.json");

        let first = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![Task {
                id: "first".to_string(),
                title: "first".to_string(),
                title_html: None,
                created_at: Some(1),
                completed_at: None,
            }],
        };
        let second = StoreFile {
            version: STORE_VERSION,
            settings: Settings::default(),
            tasks: vec![Task {
                id: "second".to_string(),
                title: "second".to_string(),
                title_html: None,
                created_at: Some(2),
                completed_at: None,
            }],
        };

        save_to_path(&path, &first).unwrap();
        save_to_path(&path, &second).unwrap();

        let content = fs::read_to_string(&path).unwrap();
        let parsed: StoreFile = serde_json::from_str(&content).unwrap();
        assert_eq!(parsed.tasks.len(), 1);
        assert_eq!(parsed.tasks[0].title, "second");

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn clamps_retention_to_the_supported_range() {
        assert_eq!(clamp_retention_days(0), MIN_RETENTION_DAYS);
        assert_eq!(clamp_retention_days(30), 30);
        assert_eq!(clamp_retention_days(100_000), MAX_RETENTION_DAYS);
    }
}
