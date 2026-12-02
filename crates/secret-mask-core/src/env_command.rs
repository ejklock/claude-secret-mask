//! The output of a Bash command that names an env file, masked as an env file.

use crate::env_file::{is_env_file, mask_env_file_text};
use crate::js;
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static SHELL_SEPARATORS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!("[{};&|<>()]+", js::WS)).expect("SHELL_SEPARATORS compiles")
});

fn unquote(word: &str) -> &str {
    let quote = |c: char| c == '"' || c == '\'';
    word.trim_start_matches(quote).trim_end_matches(quote)
}

/// True when a word of the command, split on whitespace and the shell operators and stripped
/// of its quotes, has an env file basename.
fn names_env_file(command: &str) -> bool {
    SHELL_SEPARATORS
        .split(command)
        .map(unquote)
        .any(|word| !word.is_empty() && is_env_file(word))
}

/// The Bash result with stdout and stderr masked as an env file when the command names one;
/// `None` when it names none or the output holds nothing to hide.
#[must_use]
pub fn mask_env_command_output(
    tool_input: Option<&Value>,
    tool_response: Option<&Value>,
) -> Option<Value> {
    let command = tool_input?.as_object()?.get("command")?.as_str()?;
    if !names_env_file(command) {
        return None;
    }
    let mut output = tool_response?.as_object()?.clone();
    let mut changed = false;
    for field in ["stdout", "stderr"] {
        if let Some(Value::String(text)) = output.get(field) {
            let (masked, field_changed) = mask_env_file_text(text);
            changed |= field_changed;
            output.insert(field.to_owned(), Value::String(masked));
        }
    }
    changed.then_some(Value::Object(output))
}
