//! The literal value of a secret-named assignment: `NAME=value`, a quoted string after `:` or
//! `=`, and a YAML plain scalar line.

use crate::{MASK_TEXT, js, regex_util::replace_fancy};
use fancy_regex::Regex as FancyRegex;
use regex::Regex;
use std::sync::LazyLock;

const SECRET_WORDS: &[&str] = &[
    "secret",
    "secrets",
    "token",
    "password",
    "passwd",
    "passphrase",
    "pass",
    "pwd",
    "credential",
    "credentials",
    "apikey",
    "dsn",
    "salt",
];
const SECRET_LAST_WORDS: &[&str] = &["key", "keys"];
const NEVER_SECRET_NAMES: &[&str] = &["pwd", "oldpwd"];

static CAMEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("([a-z0-9])([A-Z])").expect("CAMEL compiles"));
static WORD_SEPARATORS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("[_.-]+").expect("WORD_SEPARATORS compiles"));

/// Splits on "_", "-", "." and lower-to-upper camelCase boundaries; comparison is
/// case-insensitive.
#[must_use]
pub fn is_secret_name(name: &str) -> bool {
    if NEVER_SECRET_NAMES.contains(&name.to_lowercase().as_str()) {
        return false;
    }
    let split = CAMEL.replace_all(name, "${1}_${2}");
    let words: Vec<String> = WORD_SEPARATORS
        .split(&split)
        .map(str::to_lowercase)
        .filter(|word| !word.is_empty())
        .collect();
    words
        .iter()
        .any(|word| SECRET_WORDS.contains(&word.as_str()))
        || words
            .last()
            .is_some_and(|last| SECRET_LAST_WORDS.contains(&last.as_str()))
}

// A name is only recognized at its start: the lookbehind keeps every scan linear, because a
// match can begin only once per run of name characters.
const NAME: &str = r"(?<![A-Za-z0-9_.-])([A-Za-z0-9_][A-Za-z0-9_.-]{0,100})";

static UNQUOTED: LazyLock<FancyRegex> = LazyLock::new(|| {
    let ws = js::WS;
    crate::regex_util::fancy(&format!(r#"{NAME}=(?!=)([^{ws}"'`,;&|()\[\]{{}}<>]+)"#))
});

static QUOTED: LazyLock<FancyRegex> = LazyLock::new(|| {
    let lt = js::LT;
    crate::regex_util::fancy(&format!(
        r#"{NAME}(["']?[ \t]*[:=][ \t]*)(?:"((?:[^"\\\n]|\\[^{lt}])+)"|'([^'\n]+)')"#
    ))
});

// JavaScript's multiline `^` and `$` see every line terminator as a line edge.
static YAML_SCALAR: LazyLock<FancyRegex> = LazyLock::new(|| {
    let (ws, lt) = (js::WS, js::LT);
    crate::regex_util::fancy(&format!(
        r#"(?:^|(?<=[{lt}]))([ \t]*(?:-[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]{{0,100}})(:[ \t]+)([^{ws}'"$&*!|>{{\[#][^{ws}]*)([ \t]+#[^{lt}]*)?[ \t\r]*(?=[{lt}]|$)"#
    ))
});

fn is_reference(value: &str) -> bool {
    value.starts_with('$') || value.starts_with("{{")
}

fn mask_unquoted(text: &str) -> String {
    replace_fancy(&UNQUOTED, text, |caps| {
        let (name, value) = (caps.get(1)?.as_str(), caps.get(2)?.as_str());
        (is_secret_name(name) && !is_reference(value)).then(|| format!("{name}={MASK_TEXT}"))
    })
}

fn mask_quoted(text: &str) -> String {
    replace_fancy(&QUOTED, text, |caps| {
        let (name, between) = (caps.get(1)?.as_str(), caps.get(2)?.as_str());
        let double = caps.get(3).map(|value| value.as_str());
        let value = double
            .or_else(|| caps.get(4).map(|value| value.as_str()))
            .unwrap_or("");
        if !is_secret_name(name) || is_reference(value) {
            return None;
        }
        let quote = if double.is_none() { '\'' } else { '"' };
        Some(format!("{name}{between}{quote}{MASK_TEXT}{quote}"))
    })
}

// A type annotation or a statement in source code reads like a YAML scalar: "password: string;".
const TYPE_NAMES: &[&str] = &[
    "string", "number", "boolean", "bigint", "symbol", "any", "unknown", "never", "object", "void",
    "Buffer", "String", "Number", "Boolean", "Object", "str", "int", "float", "bool", "bytes",
    "dict", "list",
];

const CODE_EXTENSIONS: &[&str] = &[
    "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "kt", "rb",
    "php", "cs", "swift",
];

fn is_code_file(file: Option<&str>) -> bool {
    let Some(file) = file else {
        return false;
    };
    let basename = crate::env_file::basename(file);
    basename
        .rfind('.')
        .is_some_and(|dot| CODE_EXTENSIONS.contains(&basename[dot + 1..].to_lowercase().as_str()))
}

fn is_type_or_statement(value: &str) -> bool {
    value.ends_with(';') || value.ends_with(',') || TYPE_NAMES.contains(&value)
}

fn mask_yaml_scalars(text: &str) -> String {
    replace_fancy(&YAML_SCALAR, text, |caps| {
        let lead = caps.get(1)?.as_str();
        let name = caps.get(2)?.as_str();
        let colon = caps.get(3)?.as_str();
        let value = caps.get(4)?.as_str();
        let comment = caps.get(5).map_or("", |comment| comment.as_str());
        (is_secret_name(name) && !is_type_or_statement(value))
            .then(|| format!("{lead}{name}{colon}{MASK_TEXT}{comment}"))
    })
}

/// Keeps the name and the operator of a secret-named assignment and hides a literal value.
/// Empty values and references such as `$NAME` or `{{ name }}` are left alone; the YAML form
/// is skipped for a type name, a value ending in ";" or ",", and a source-code `file`.
#[must_use]
pub fn mask_secret_assignments(text: &str, file: Option<&str>) -> String {
    let assignments = mask_quoted(&mask_unquoted(text));
    if is_code_file(file) {
        assignments
    } else {
        mask_yaml_scalars(&assignments)
    }
}
