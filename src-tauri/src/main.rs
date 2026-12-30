#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs, io,
    io::Write,
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder,
};

struct BackendProcess(Mutex<Option<Child>>);

struct BackendLaunch {
    child: Option<Child>,
    url: String,
}

const BACKEND_START_TIMEOUT: Duration = Duration::from_secs(60);

fn reserve_port() -> io::Result<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

fn wait_for_backend(port: u16, child: &mut Child) -> Result<(), String> {
    let started_at = Instant::now();
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    while started_at.elapsed() < BACKEND_START_TIMEOUT {
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            return Err(format!("O backend encerrou antes de iniciar ({status})."));
        }

        if TcpStream::connect_timeout(&address, Duration::from_millis(200)).is_ok() {
            return Ok(());
        }

        thread::sleep(Duration::from_millis(180));
    }

    Err(format!(
        "Tempo esgotado aguardando o backend local em 127.0.0.1:{port} ({} segundos).",
        BACKEND_START_TIMEOUT.as_secs()
    ))
}

fn copy_if_missing(source: &Path, target: &Path) -> io::Result<()> {
    if target.exists() || !source.exists() {
        return Ok(());
    }

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(source, target)?;
    Ok(())
}

fn development_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri deve ficar dentro do repositorio")
        .to_path_buf()
}

#[cfg(windows)]
fn command_path(path: PathBuf) -> PathBuf {
    let display = path.to_string_lossy();
    if let Some(network_path) = display.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{network_path}"));
    }
    if let Some(local_path) = display.strip_prefix(r"\\?\") {
        return PathBuf::from(local_path);
    }
    path
}

#[cfg(not(windows))]
fn command_path(path: PathBuf) -> PathBuf {
    path
}

fn installed_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let resources = command_path(
        app.path()
            .resource_dir()
            .map_err(|error| error.to_string())?,
    );
    let backend = resources.join("backend");
    let data_root = command_path(
        app.path()
            .app_data_dir()
            .map_err(|error| error.to_string())?,
    );
    let node = resources.join(if cfg!(windows) { "node.exe" } else { "node" });

    fs::create_dir_all(data_root.join("config")).map_err(|error| error.to_string())?;
    fs::create_dir_all(data_root.join("credentials")).map_err(|error| error.to_string())?;
    fs::create_dir_all(data_root.join("models")).map_err(|error| error.to_string())?;
    fs::create_dir_all(data_root.join("runtime")).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&data_root, fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }

    copy_if_missing(
        &backend.join("config/rules.example.json"),
        &data_root.join("config/rules.json"),
    )
    .map_err(|error| error.to_string())?;

    Ok((backend, data_root, node))
}

fn launch_backend(app: &AppHandle) -> Result<BackendLaunch, String> {
    let port = reserve_port().map_err(|error| error.to_string())?;
    let url = format!("http://127.0.0.1:{port}");

    let (entry, working_dir, node) = if cfg!(debug_assertions) {
        let root = development_root();
        (
            root.join("src/app-server.js"),
            root,
            PathBuf::from(std::env::var("LIVE_TRIGGER_NODE").unwrap_or_else(|_| "node".into())),
        )
    } else {
        let (backend, data_root, node) = installed_paths(app)?;
        (backend.join("src/app-server.js"), data_root, node)
    };

    if !entry.exists() {
        return Err(format!("Backend nao encontrado em {}", entry.display()));
    }

    let log_path = working_dir.join("runtime/tauri-backend.log");
    if let Some(parent) = log_path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut stdout = fs::File::create(&log_path).map_err(|error| error.to_string())?;
    writeln!(stdout, "[tauri] Node: {}", node.display()).map_err(|error| error.to_string())?;
    writeln!(stdout, "[tauri] Backend: {}", entry.display()).map_err(|error| error.to_string())?;
    writeln!(stdout, "[tauri] Dados: {}", working_dir.display())
        .map_err(|error| error.to_string())?;
    writeln!(stdout, "[tauri] Aguardando {url}").map_err(|error| error.to_string())?;
    stdout.flush().map_err(|error| error.to_string())?;
    let stderr = stdout.try_clone().map_err(|error| error.to_string())?;

    let mut command = Command::new(node);
    if !cfg!(debug_assertions) {
        for key in ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET",
            "YOUTUBE_CLIENT_SECRET_PATH", "YOUTUBE_TOKEN_PATH", "OPENAI_API_KEY",
            "OPENAI_TRANSCRIPTION_MODEL", "TRANSCRIPT_SOURCE", "DRY_RUN"] {
            command.env_remove(key);
        }
    }
    command
        .arg(entry)
        .arg(format!("--panel-port={port}"))
        .current_dir(working_dir)
        .env("BOT_DESKTOP_RUNTIME", "tauri")
        .env("BOT_DESKTOP_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }

    let mut child = command
        .spawn()
        .map_err(|error| format!("Nao foi possivel iniciar o motor Node. Detalhes: {error}"))?;

    if let Err(error) = wait_for_backend(port, &mut child) {
        terminate_backend(&mut child);
        return Err(format!("{error} Consulte o log: {}", log_path.display()));
    }
    Ok(BackendLaunch {
        child: Some(child),
        url,
    })
}

fn build_main_window(app: &AppHandle, url: &str) -> tauri::Result<()> {
    let local_url: tauri::Url = url.parse().expect("URL local valida");
    let parsed_url = url.parse().expect("URL local valida");

    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(parsed_url))
        .title("AAMD — All Admins Must Die")
        .inner_size(1460.0, 960.0)
        .min_inner_size(980.0, 700.0)
        .center()
        .initialization_script("window.__LIVE_TRIGGER_DESK_RUNTIME__ = 'tauri';")
        .on_navigation(move |target| {
            if target.origin() == local_url.origin() {
                true
            } else {
                if matches!(target.scheme(), "http" | "https") {
                    let _ = tauri_plugin_opener::open_url(target.as_str(), None::<&str>);
                }
                false
            }
        })
        .on_new_window(|target, _features| {
            if matches!(target.scheme(), "http" | "https") {
                let _ = tauri_plugin_opener::open_url(target.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .build()?;

    Ok(())
}

fn terminate_backend(child: &mut Child) {
    if let Some(mut input) = child.stdin.take() {
        let _ = input.write_all(b"shutdown\n");
    }
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(5) {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(unix)]
    {
        // The backend starts its own process group. Kill only that owned group,
        // including audio helpers, if graceful shutdown has failed.
        let _ = Command::new("/bin/kill")
            .args(["-KILL", "--", &format!("-{}", child.id())])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn stop_backend(app: &AppHandle) {
    let Some(state) = app.try_state::<BackendProcess>() else {
        return;
    };

    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut child) = guard.take() {
            terminate_backend(&mut child);
        }
    };
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let launch = launch_backend(app.handle())
                .map_err(|message| io::Error::new(io::ErrorKind::Other, message))?;
            app.manage(BackendProcess(Mutex::new(launch.child)));
            if let Err(error) = build_main_window(app.handle(), &launch.url) {
                stop_backend(app.handle());
                return Err(error.into());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("falha ao iniciar o AAMD");

    app.run(|app, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            stop_backend(app);
        }
    });
}
