#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

const DEFAULT_APPS: &str = include_str!("../../apps.json");
const MODULE: &str = "Microsoft.WinGet.Client";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "PascalCase")]
struct App {
    id: String,
    name: String,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Installed {
    id: Option<String>,
    installed_version: Option<String>,
    is_update_available: bool,
    available: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
struct Row {
    name: String,
    id: String,
    version: String,
    available: String,
    status: &'static str,
}

#[derive(Default)]
struct Cache(Mutex<Vec<Installed>>);

fn e2s(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn merge(list: &[App], installed: &[Installed]) -> Vec<Row> {
    // winget Id không phân biệt hoa thường
    let map: HashMap<String, &Installed> = installed
        .iter()
        .filter_map(|p| p.id.as_ref().map(|id| (id.to_lowercase(), p)))
        .collect();
    list.iter()
        .map(|a| {
            let p = map.get(&a.id.to_lowercase());
            let update = p.is_some_and(|p| p.is_update_available);
            Row {
                name: a.name.clone(),
                id: a.id.clone(),
                version: p
                    .and_then(|p| p.installed_version.clone())
                    .unwrap_or_default(),
                available: if update {
                    p.and_then(|p| p.available.clone()).unwrap_or_default()
                } else {
                    String::new()
                },
                status: match p {
                    None => "Chưa cài",
                    Some(_) if update => "Có bản mới",
                    Some(_) => "Đã cài",
                },
            }
        })
        .collect()
}

fn apps_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(e2s)?;
    fs::create_dir_all(&dir).map_err(e2s)?;
    Ok(dir.join("apps.json"))
}

fn load_apps(path: &Path) -> Result<Vec<App>, String> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => DEFAULT_APPS.to_string(),
        Err(e) => return Err(e2s(e)),
    };
    // File hỏng thì báo lỗi, không ghi đè, để khỏi mất danh sách của người dùng
    serde_json::from_str(&text)
        .map_err(|e| format!("apps.json lỗi định dạng ({}): {e}", path.display()))
}

fn save_apps(path: &Path, list: &[App]) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(list).map_err(e2s)?).map_err(e2s)?;
    fs::rename(&tmp, path).map_err(e2s)
}

/// Chạy PowerShell, tham số truyền qua biến môi trường (không ghép vào script) và kết quả trả về dạng JSON.
fn run_ps(script: &str, arg: &Value, import: bool) -> Result<Value, String> {
    let prelude = if import {
        format!("if (-not (Get-Module -ListAvailable {MODULE})) {{ [Console]::Error.Write('MODULE_MISSING'); exit 3 }}; Import-Module {MODULE};")
    } else {
        String::new()
    };
    let full = format!(
        "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; {prelude} $a = $env:MYSETUP_ARG | ConvertFrom-Json; {script}"
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &full,
    ])
    .env("MYSETUP_ARG", arg.to_string());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: không nháy cửa sổ console
    }
    let out = cmd.output().map_err(e2s)?;
    if out.status.code() == Some(3) {
        return Err("MODULE_MISSING".into());
    }
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let text = text.trim().trim_start_matches('\u{feff}');
    if text.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(text).map_err(|e| format!("Không đọc được kết quả PowerShell: {e}"))
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(e2s)?
}

#[tauri::command]
fn list_apps(app: AppHandle, cache: State<Cache>) -> Result<Vec<Row>, String> {
    let list = load_apps(&apps_path(&app)?)?;
    Ok(merge(&list, &cache.0.lock().unwrap()))
}

#[tauri::command]
async fn refresh(app: AppHandle, cache: State<'_, Cache>) -> Result<Vec<Row>, String> {
    let v = blocking(|| {
        run_ps(
            "ConvertTo-Json -Depth 3 -InputObject @(Get-WinGetPackage | Select-Object Id, InstalledVersion, IsUpdateAvailable, @{ n = 'Available'; e = { @($_.AvailableVersions)[0] } })",
            &Value::Null,
            true,
        )
    })
    .await?;
    *cache.0.lock().unwrap() = serde_json::from_value(v).map_err(e2s)?;
    list_apps(app, cache)
}

#[tauri::command]
async fn run_action(action: String, ids: Vec<String>) -> Result<Vec<String>, String> {
    let cmdlet = match action.as_str() {
        "install" => "Install-WinGetPackage",
        "update" => "Update-WinGetPackage",
        _ => return Err(format!("Thao tác không hợp lệ: {action}")),
    };
    let script = format!(
        "$ErrorActionPreference = 'Continue'; ConvertTo-Json -InputObject @(foreach ($id in $a) {{ try {{ $r = {cmdlet} -Id $id -MatchOption EqualsCaseInsensitive -Mode Silent; \"$id -> $($r.Status) $($r.ExtendedErrorCode)\" }} catch {{ \"$id -> LỖI: $_\" }} }})"
    );
    let v = blocking(move || run_ps(&script, &serde_json::json!(ids), true)).await?;
    serde_json::from_value(v).map_err(e2s)
}

#[tauri::command]
async fn search(query: String) -> Result<Value, String> {
    blocking(move || {
        run_ps(
            "ConvertTo-Json -Depth 3 -InputObject @(Find-WinGetPackage -Query $a | Select-Object -First 50 Name, Id, Version, Source)",
            &serde_json::json!(query),
            true,
        )
    })
    .await
}

#[tauri::command]
fn add_apps(app: AppHandle, cache: State<Cache>, apps: Vec<App>) -> Result<Vec<Row>, String> {
    let path = apps_path(&app)?;
    let mut list = load_apps(&path)?;
    for a in apps {
        if !list.iter().any(|x| x.id.eq_ignore_ascii_case(&a.id)) {
            list.push(a);
        }
    }
    save_apps(&path, &list)?;
    list_apps(app, cache)
}

#[tauri::command]
fn remove_apps(app: AppHandle, cache: State<Cache>, ids: Vec<String>) -> Result<Vec<Row>, String> {
    let path = apps_path(&app)?;
    let mut list = load_apps(&path)?;
    list.retain(|a| !ids.contains(&a.id));
    save_apps(&path, &list)?;
    list_apps(app, cache)
}

#[tauri::command]
async fn install_module() -> Result<(), String> {
    let script = format!(
        "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope CurrentUser | Out-Null; Install-Module {MODULE} -Scope CurrentUser -Force -AllowClobber"
    );
    blocking(move || run_ps(&script, &Value::Null, false).map(|_| ())).await
}

#[tauri::command]
fn apps_file(app: AppHandle) -> Result<String, String> {
    Ok(apps_path(&app)?.display().to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(Cache::default())
        .invoke_handler(tauri::generate_handler![
            list_apps,
            refresh,
            run_action,
            search,
            add_apps,
            remove_apps,
            install_module,
            apps_file
        ])
        .run(tauri::generate_context!())
        .expect("không khởi động được My-Setup");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str) -> App {
        App {
            id: id.into(),
            name: id.into(),
        }
    }
    fn inst(id: &str, ver: &str, upd: bool, avail: &str) -> Installed {
        Installed {
            id: Some(id.into()),
            installed_version: Some(ver.into()),
            is_update_available: upd,
            available: Some(avail.into()),
        }
    }

    #[test]
    fn merge_statuses() {
        let list = [app("Git.Git"), app("7zip.7zip"), app("Foo.Bar")];
        let installed = [
            inst("git.git", "2.40", true, "2.47"),
            inst("7zip.7zip", "24.08", false, "24.08"),
            Installed::default(),
        ];
        let r = merge(&list, &installed);
        assert_eq!(r.len(), 3);
        assert_eq!(
            (r[0].status, r[0].available.as_str()),
            ("Có bản mới", "2.47")
        );
        assert_eq!(
            (r[1].status, r[1].version.as_str(), r[1].available.as_str()),
            ("Đã cài", "24.08", "")
        );
        assert_eq!((r[2].status, r[2].version.as_str()), ("Chưa cài", ""));
    }

    #[test]
    fn default_list_parses() {
        assert!(!serde_json::from_str::<Vec<App>>(DEFAULT_APPS)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn save_load_roundtrip_and_missing_file() {
        let path = std::env::temp_dir().join(format!("mysetup-test-{}.json", std::process::id()));
        let _ = fs::remove_file(&path);
        assert_eq!(
            load_apps(&path).unwrap(),
            serde_json::from_str::<Vec<App>>(DEFAULT_APPS).unwrap()
        );
        let list = vec![app("A.B")];
        save_apps(&path, &list).unwrap();
        assert_eq!(load_apps(&path).unwrap(), list);
        fs::write(&path, "{ broken").unwrap();
        assert!(load_apps(&path).is_err());
        fs::remove_file(&path).unwrap();
    }
}
