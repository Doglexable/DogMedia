#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn is_production() -> bool {
    if !cfg!(debug_assertions) {
        if let Ok(env) = std::env::var("DOGMEDIA_ENV").or_else(|_| std::env::var("APP_ENV")) {
            if env.eq_ignore_ascii_case("development") || env.eq_ignore_ascii_case("dev") {
                return false;
            }
        }
        return true;
    }
    for var in &["DOGMEDIA_ENV", "APP_ENV", "NODE_ENV", "PFS_ENV"] {
        if let Ok(val) = std::env::var(var) {
            if val.eq_ignore_ascii_case("production") || val.eq_ignore_ascii_case("prod") {
                return true;
            }
        }
    }
    false
}

#[cfg(target_os = "windows")]
fn configure_windows_gstreamer_env() {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(app_dir) = exe_path.parent() {
            let app_dir_str = app_dir.to_string_lossy();
            if let Ok(path) = std::env::var("PATH") {
                let new_path = format!("{};{}", app_dir_str, path);
                unsafe { std::env::set_var("PATH", new_path) };
            }
            if std::env::var_os("GST_PLUGIN_SYSTEM_PATH_1_0").is_none() {
                unsafe { std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", "") };
            }
            if std::env::var_os("GST_PLUGIN_PATH_1_0").is_none() {
                let plugin_path = app_dir.join("lib").join("gstreamer-1.0");
                if plugin_path.exists() {
                    unsafe { std::env::set_var("GST_PLUGIN_PATH_1_0", plugin_path) };
                }
            }
            if std::env::var_os("GST_PLUGIN_SCANNER_1_0").is_none() {
                let scanner_path = app_dir
                    .join("libexec")
                    .join("gstreamer-1.0")
                    .join("gst-plugin-scanner.exe");
                if scanner_path.exists() {
                    unsafe { std::env::set_var("GST_PLUGIN_SCANNER_1_0", scanner_path) };
                }
            }
            if std::env::var_os("GST_REGISTRY_1_0").is_none() {
                let local_app_data = std::env::var("LOCALAPPDATA")
                    .map(std::path::PathBuf::from)
                    .or_else(|_| {
                        std::env::var("USERPROFILE")
                            .map(|u| std::path::PathBuf::from(u).join("AppData").join("Local"))
                    })
                    .unwrap_or_else(|_| std::path::PathBuf::from("."));
                let dogmedia_dir = local_app_data.join("Dogmedia");
                let _ = std::fs::create_dir_all(&dogmedia_dir);
                let registry_file = dogmedia_dir.join("gstreamer-registry.bin");
                unsafe { std::env::set_var("GST_REGISTRY_1_0", registry_file) };
            }
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" {
    fn FreeConsole() -> i32;
}

fn main() {
    let production = is_production();

    #[cfg(target_os = "windows")]
    {
        configure_windows_gstreamer_env();
        if production {
            unsafe {
                FreeConsole();
            }
        }
    }

    if !production {
        eprintln!("dogmedia-desktop pid={}", std::process::id());
    }

    let arguments: Vec<String> = std::env::args().collect();
    if arguments
        .iter()
        .any(|argument| argument == "--memory-snapshot")
    {
        match dogmedia_desktop::diagnostics::process_memory_snapshot() {
            Ok(snapshot) => println!("{snapshot}"),
            Err(error) => eprintln!("memory snapshot unavailable: {error}"),
        }
        return;
    }
    let memory_watch = arguments
        .iter()
        .any(|argument| argument == "--memory-watch" || argument.starts_with("--memory-watch="));
    if memory_watch {
        let interval_secs = arguments
            .iter()
            .position(|arg| arg == "--memory-watch")
            .and_then(|idx| arguments.get(idx + 1))
            .and_then(|val| val.parse::<u64>().ok())
            .or_else(|| {
                arguments
                    .iter()
                    .find_map(|arg| arg.strip_prefix("--memory-watch=")?.parse::<u64>().ok())
            })
            .unwrap_or(60);

        std::thread::spawn(move || {
            match dogmedia_desktop::diagnostics::process_memory_snapshot() {
                Ok(snapshot) => eprintln!("memory {snapshot}"),
                Err(error) => eprintln!("memory snapshot unavailable: {error}"),
            }
            loop {
                std::thread::sleep(std::time::Duration::from_secs(interval_secs));
                match dogmedia_desktop::diagnostics::process_memory_snapshot() {
                    Ok(snapshot) => eprintln!("memory {snapshot}"),
                    Err(error) => eprintln!("memory snapshot unavailable: {error}"),
                }
            }
        });
    }

    // Silence logs in production unless RUST_LOG is explicitly provided
    if !production || std::env::var_os("RUST_LOG").is_some() {
        let filter = tracing_subscriber::EnvFilter::from_default_env().add_directive(
            "calloop::loop_logic=error"
                .parse()
                .expect("valid calloop tracing directive"),
        );
        tracing_subscriber::fmt()
            .with_env_filter(filter)
            .without_time()
            .init();
    }

    dogmedia_desktop::ui::run();
}
