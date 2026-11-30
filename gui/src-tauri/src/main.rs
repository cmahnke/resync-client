#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use clap::{Parser, Subcommand};
use std::env;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[derive(Parser, Debug)]
#[command(name = "resync-client", version, about = "ResourceSync desktop client and CLI")]
struct Cli {
    #[arg(long, global = true)]
    url: Option<String>,
    #[arg(long, global = true)]
    format: Option<String>,
    #[arg(long, global = true)]
    verbose: bool,
    #[command(subcommand)]
    command: Option<Commands>
}

#[derive(Subcommand, Debug)]
enum Commands {
    Discover,
    List,
    Changes,
    Sync {
        #[arg(short, long)]
        destination: String,
        #[arg(long)]
        overwrite: bool
    }
}

fn node_binary() -> String {
    if let Ok(path) = env::var("RESYNC_NODE_BIN") {
        return path;
    }
    let binaries = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
    if let Ok(entries) = std::fs::read_dir(binaries) {
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_file() && name.starts_with("node-") {
                return path.to_string_lossy().to_string();
            }
        }
    }
    "node".to_string()
}

fn cli_module() -> String {
    if let Ok(path) = env::var("RESYNC_CLI_MODULE") {
        return path;
    }
    let local = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/cli/dist/program.js");
    if local.exists() {
        return local.to_string_lossy().to_string();
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(mac_os) = exe.parent() {
            for candidate in [
                mac_os.join("../Resources/_up_/packages/cli/dist/program.js"),
                mac_os.join("../Resources/_up_/cli/dist/program.js"),
                mac_os.join("../Resources/cli/dist/program.js"),
                mac_os.join("../Resources/dist/program.js"),
            ] {
                if candidate.exists() {
                    return candidate.to_string_lossy().to_string();
                }
            }
        }
    }
    "node_modules/@projektemacher/resync-cli/dist/program.js".to_string()
}

fn headless(cli: &Cli, command: &Commands) -> i32 {
    let mut args = vec!["resync-cli".to_string()];
    match command {
        Commands::Discover => args.push("discover".to_string()),
        Commands::List => args.push("list".to_string()),
        Commands::Changes => args.push("changes".to_string()),
        Commands::Sync { destination, overwrite } => {
            args.push("sync".to_string());
            args.push("--destination".to_string());
            args.push(destination.clone());
            if *overwrite {
                args.push("--overwrite".to_string());
            }
        }
    }
    if let Some(url) = &cli.url {
        args.push("--url".to_string());
        args.push(url.clone());
    }
    if let Some(format) = &cli.format {
        args.push("--format".to_string());
        args.push(format.clone());
    }
    if cli.verbose {
        args.push("--verbose".to_string());
    }
    let module_path = PathBuf::from(cli_module());
    let module_url = format!("file://{}", module_path.to_string_lossy());
    let full_args = {
        let mut argv = vec!["node".to_string()];
        argv.extend(args);
        serde_json::to_string(&argv).unwrap_or_else(|_| "[]".to_string())
    };
    let script = format!("import {{ run }} from {module_url:?}; await run({full_args});");
    match Command::new(node_binary())
        .arg("--input-type=module")
        .arg("-e")
        .arg(script)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()
    {
        Ok(status) => status.code().unwrap_or(1),
        Err(error) => {
            eprintln!("failed to launch ResourceSync CLI: {error}");
            1
        }
    }
}

fn main() {
    let cli = Cli::parse();
    if let Some(command) = &cli.command {
        let code = headless(&cli, command);
        std::process::exit(code);
    }
    resync_gui_lib::run(cli.url.clone());
}
