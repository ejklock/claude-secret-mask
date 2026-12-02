//! Known values: the secret values of the env files directly inside the working directory and
//! of the hook's environment, hidden wherever they appear.

use crate::env_file::{EnvEntry, is_env_file, parse_env_entries};
use crate::secret_assignments::is_secret_name;
use crate::{MASK_TEXT, WITHHELD_TEXT, js};
use std::fs::File;
use std::io::Read as _;
use std::path::Path;

const SECRET_MIN_LENGTH: usize = 8;
const ANY_NAME_MIN_LENGTH: usize = 16;
const ANY_NAME_MIN_CLASSES: usize = 3;
const MAX_ENV_FILE_BYTES: u64 = 1024 * 1024;
const NEVER_KNOWN_NAMES: &[&str] = &["pwd", "oldpwd"];
const PATH_PREFIXES: &[&str] = &["/", "./", "../", "~/"];
// Punctuation of a URL, a host:port or a path; it must not lift such a value to three classes.
const URL_PATH_PUNCTUATION: &str = ":/.-_@";

fn is_reference(value: &str) -> bool {
    value.starts_with('$') || value.starts_with("{{")
}

fn class_count(value: &str) -> usize {
    [
        value.chars().any(|c| c.is_ascii_lowercase()),
        value.chars().any(|c| c.is_ascii_uppercase()),
        value.chars().any(|c| c.is_ascii_digit()),
        value
            .chars()
            .any(|c| !c.is_ascii_alphanumeric() && !URL_PATH_PUNCTUATION.contains(c)),
    ]
    .into_iter()
    .filter(|&present| present)
    .count()
}

fn is_mixed_value(value: &str) -> bool {
    js::utf16_len(value) >= ANY_NAME_MIN_LENGTH
        && !value.contains(js::is_ws)
        && !value.contains("://")
        && !PATH_PREFIXES.iter().any(|prefix| value.starts_with(prefix))
        && class_count(value) >= ANY_NAME_MIN_CLASSES
}

fn is_known_value(entry: &EnvEntry) -> bool {
    let value = entry.value.as_str();
    if value.is_empty()
        || NEVER_KNOWN_NAMES.contains(&entry.name.to_lowercase().as_str())
        || is_reference(value)
        || value.contains(MASK_TEXT)
        || value.contains(WITHHELD_TEXT)
        || MASK_TEXT.contains(value)
        || WITHHELD_TEXT.contains(value)
    {
        return false;
    }
    (is_secret_name(&entry.name) && js::utf16_len(value) >= SECRET_MIN_LENGTH)
        || is_mixed_value(value)
}

/// The values worth hiding, without duplicates, the longest first.
#[must_use]
pub fn select_known_values(entries: &[EnvEntry]) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    for entry in entries.iter().filter(|entry| is_known_value(entry)) {
        if !values.contains(&entry.value) {
            values.push(entry.value.clone());
        }
    }
    values.sort_by_key(|value| std::cmp::Reverse(js::utf16_len(value)));
    values
}

/// Replaces every literal occurrence of each value, in the given order.
#[must_use]
pub fn mask_known_values(text: &str, values: &[String]) -> String {
    let mut masked = text.to_owned();
    for value in values {
        if !value.is_empty() && masked.contains(value.as_str()) {
            masked = masked.replace(value.as_str(), MASK_TEXT);
        }
    }
    masked
}

fn read_head(path: &Path) -> Option<String> {
    if !std::fs::metadata(path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_ENV_FILE_BYTES)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The env file names directly inside `cwd`, in byte order as Node's `readdirSync` lists them.
fn env_file_names(cwd: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(cwd) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| is_env_file(name))
        .collect();
    names.sort();
    names
}

/// Node's `path.join` for an absolute directory: the segments joined, then `.` and `..`
/// resolved by text, so a `..` after a symlink names the same file Node opens.
fn join_normalized(dir: &str, name: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    for segment in dir.split('/').chain(std::iter::once(name)) {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            segment => segments.push(segment),
        }
    }
    format!("/{}", segments.join("/"))
}

fn with_lines(entry: EnvEntry) -> Vec<EnvEntry> {
    let lines: Vec<EnvEntry> = if entry.value.contains('\n') {
        js::split_lines(&entry.value)
            .into_iter()
            .filter(|line| js::utf16_len(line) >= SECRET_MIN_LENGTH)
            .map(|value| EnvEntry {
                name: entry.name.clone(),
                value: value.to_owned(),
            })
            .collect()
    } else {
        Vec::new()
    };
    std::iter::once(entry).chain(lines).collect()
}

/// The candidate values of a project: every env file directly inside an absolute `cwd`, then
/// the given environment, selected. It never fails; an unreadable file contributes nothing.
#[must_use]
pub fn load_known_values(cwd: Option<&str>, env: Vec<(String, String)>) -> Vec<String> {
    let mut entries = Vec::new();
    if let Some(cwd) = cwd.filter(|cwd| cwd.starts_with('/')) {
        for name in env_file_names(Path::new(cwd)) {
            if let Some(text) = read_head(Path::new(&join_normalized(cwd, &name))) {
                entries.extend(parse_env_entries(&text).into_iter().flat_map(with_lines));
            }
        }
    }
    entries.extend(
        env.into_iter()
            .map(|(name, value)| EnvEntry { name, value }),
    );
    select_known_values(&entries)
}
