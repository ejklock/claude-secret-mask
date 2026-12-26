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

/// Splits on "_", "-", "." and lower-to-upper camelCase boundaries, in lower case.
fn name_words(name: &str) -> Vec<String> {
    let split = CAMEL.replace_all(name, "${1}_${2}");
    WORD_SEPARATORS
        .split(&split)
        .map(str::to_lowercase)
        .filter(|word| !word.is_empty())
        .collect()
}

fn has_secret_word(words: &[String]) -> bool {
    words
        .iter()
        .any(|word| SECRET_WORDS.contains(&word.as_str()))
}

/// True for a name with a secret word anywhere, or "key" or "keys" as its last word.
#[must_use]
pub fn is_secret_name(name: &str) -> bool {
    if NEVER_SECRET_NAMES.contains(&name.to_lowercase().as_str()) {
        return false;
    }
    let words = name_words(name);
    has_secret_word(&words)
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

// A value ends at its first delimiter or closing quote, so the rest of a secret can follow it.
// These match, right after the value, only where code can go on. They stay out of the patterns
// above: there, the engine would keep a stack entry per character of the value.
static CODE_AFTER_UNQUOTED: LazyLock<FancyRegex> = LazyLock::new(|| {
    crate::regex_util::fancy(concat!(
        r#"\A(?:$|[ \t\r\n(\[]|[)\]},;>"'`]{1,16}"#,
        r"(?:[.:]?(?:$|[ \t\r\n])|(?<=[)\]}])(?:[:(\[]|\.[A-Za-z_]|[=!]=|->)))"
    ))
});
static CODE_AFTER_QUOTED: LazyLock<FancyRegex> = LazyLock::new(|| {
    crate::regex_util::fancy(concat!(
        r"\A(?:$|[ \t\r\n>]|[,;:)\]}`](?![A-Za-z0-9_])|/>",
        r#"|\.(?:$|[ \t\r\n]|[A-Za-z_])|["'](?:$|[ \t\r\n,;)\]}]))"#
    ))
});

// Four groups of four letters are the shape of a generated app password.
const FOUR_LETTER_GROUPS: &str = "[A-Za-z]{4}(?:-[A-Za-z]{4}){3}";
static THREE_MORE_GROUPS: LazyLock<FancyRegex> =
    LazyLock::new(|| crate::regex_util::fancy(r"\A(?: [A-Za-z]{4}){3}(?![A-Za-z])"));

/// Whether a short, bounded pattern matches. Such a pattern cannot exhaust the engine's stack, so
/// an error reads as no match.
fn matches_start(pattern: &FancyRegex, text: &str) -> bool {
    pattern.is_match(text).unwrap_or(false)
}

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

const LITERALS: &[&str] = &[
    "True",
    "False",
    "None",
    "true",
    "false",
    "null",
    "nil",
    "undefined",
];
const LAMBDAS: &[&str] = &["lambda", "lambda:"];

// These names are ordinary in code (a sort key, a JSON field), so a value made of words is shown.
const WORD_VALUE_NAMES: &[&str] = &["key", "keys", "sort_keys"];
const WORDS_MAX_LENGTH: usize = 40;
// A run of 16 letters of one case is the shape of a generated password, so a word stops at 15.
static WORDS: LazyLock<FancyRegex> = LazyLock::new(|| {
    // Each camelCase word after the first has three letters or more, which few random strings have.
    let word = "(?:[A-Z]{2,15}|[A-Za-z][a-z]{0,14}|[A-Za-z][a-z]{1,14}(?:[A-Z][a-z]{2,14})+)";
    crate::regex_util::fancy(&format!(
        "^(?!{FOUR_LETTER_GROUPS}$)_*{word}(?:[._-]+{word})*_*$"
    ))
});

fn is_word_value(name: &str, value: &str) -> bool {
    WORD_VALUE_NAMES.contains(&name)
        && value.len() <= WORDS_MAX_LENGTH
        && matches_start(&WORDS, value)
}

/// An unquoted value that reads as code: a literal, a lambda, or plain words.
fn is_code_value(name: &str, value: &str) -> bool {
    LITERALS.contains(&value)
        || is_word_value(name, value)
        || (LAMBDAS.contains(&value) && !has_secret_word(&name_words(name)))
}

/// True when `rest` can follow an unquoted code value, and is not the rest of an app password.
fn code_follows(value: &str, rest: &str) -> bool {
    let is_app_password =
        value.len() == 4 && !LITERALS.contains(&value) && matches_start(&THREE_MORE_GROUPS, rest);
    !is_app_password && matches_start(&CODE_AFTER_UNQUOTED, rest)
}

fn mask_unquoted(text: &str) -> String {
    replace_fancy(&UNQUOTED, text, |caps| {
        let (name, value) = (caps.get(1)?.as_str(), caps.get(2)?.as_str());
        let rest = &text[caps.get(0)?.end()..];
        let is_code = is_code_value(name, value) && code_follows(value, rest);
        (is_secret_name(name) && !is_reference(value) && !is_code)
            .then(|| format!("{name}={MASK_TEXT}"))
    })
}

fn mask_quoted(text: &str) -> String {
    replace_fancy(&QUOTED, text, |caps| {
        let (name, between) = (caps.get(1)?.as_str(), caps.get(2)?.as_str());
        let double = caps.get(3).map(|value| value.as_str());
        let value = double
            .or_else(|| caps.get(4).map(|value| value.as_str()))
            .unwrap_or("");
        let rest = &text[caps.get(0)?.end()..];
        let is_word = is_word_value(name, value) && matches_start(&CODE_AFTER_QUOTED, rest);
        if !is_secret_name(name) || is_reference(value) || is_word {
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
        (is_secret_name(name) && !is_type_or_statement(value) && !is_code_value(name, value))
            .then(|| format!("{lead}{name}{colon}{MASK_TEXT}{comment}"))
    })
}

/// Keeps the name and the operator of a secret-named assignment and hides a literal value.
/// Empty values and references such as `$NAME` or `{{ name }}` are left alone, and so is a value
/// that reads as code: an unquoted literal such as `None`, an unquoted lambda under a name with no
/// secret word, and plain words under `key`, `keys` or `sort_keys`. A value cut short by a
/// delimiter or a closing quote is still masked unless what follows can be code. The YAML form is
/// skipped for a type name, a value ending in ";" or ",", and a source-code `file`.
#[must_use]
pub fn mask_secret_assignments(text: &str, file: Option<&str>) -> String {
    let assignments = mask_quoted(&mask_unquoted(text));
    if is_code_file(file) {
        assignments
    } else {
        mask_yaml_scalars(&assignments)
    }
}
