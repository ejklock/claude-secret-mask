//! `secret-mask hook` reads a `PostToolUse` event on stdin and writes the hook answer on stdout.

use std::io::{Read as _, Write as _};
use std::process::ExitCode;

const USAGE: &str = "usage: secret-mask hook | secret-mask --version\n";

fn hook() -> ExitCode {
    let mut bytes = Vec::new();
    if std::io::stdin().read_to_end(&mut bytes).is_err() {
        bytes.clear();
    }
    let input = String::from_utf8_lossy(&bytes);
    let env = std::env::vars_os()
        .map(|(name, value)| {
            (
                name.to_string_lossy().into_owned(),
                value.to_string_lossy().into_owned(),
            )
        })
        .collect();
    // Parsing, masking, printing and dropping a deep event all recurse, so the work runs on a
    // thread whose stack is reserved, not committed, at 256 MiB.
    let input = input.into_owned();
    let worker = std::thread::Builder::new()
        .stack_size(256 << 20)
        .spawn(move || secret_mask_core::run_hook(&input, env));
    let Ok(Ok(result)) = worker.map(std::thread::JoinHandle::join) else {
        return ExitCode::FAILURE;
    };
    match result {
        Ok(answer) => {
            let mut stdout = std::io::stdout().lock();
            if stdout
                .write_all(answer.as_bytes())
                .and_then(|()| stdout.flush())
                .is_err()
            {
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprint!("{message}");
            ExitCode::from(2)
        }
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["hook"] => hook(),
        ["--version"] => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        _ => {
            eprint!("{USAGE}");
            ExitCode::from(2)
        }
    }
}
