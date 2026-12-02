//! Env files: every value of a Read, of the rows of a Grep, and the line grammar both share.

use crate::js;
use crate::strings::map_strings;
use crate::{MASK_TEXT, WITHHELD_TEXT};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static PAIR: LazyLock<Regex> = LazyLock::new(|| {
    let ws = js::WS;
    let lt = js::LT;
    Regex::new(&format!(
        r"\A([{ws}]*(?:export[{ws}]+)?([A-Za-z_][A-Za-z0-9_.-]*)[{ws}]*=[{ws}]*)([^{lt}]*)\z"
    ))
    .expect("PAIR compiles")
});
static NUMBERED_ROW: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\A[0-9]+[:-]").expect("NUMBERED_ROW compiles"));
static ROW_LOCATION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[:-][0-9]+[:-]").expect("ROW_LOCATION compiles"));
// No real path is longer; the bound keeps a hostile row from costing a scan per separator.
const MAX_PATH_LENGTH: usize = 4096;

/// An env file is named by its basename alone; the target of a symlink is never consulted.
#[must_use]
pub fn is_env_file(file_path: &str) -> bool {
    let basename = basename(file_path);
    basename == ".env" || basename.starts_with(".env.")
}

pub(crate) fn basename(path: &str) -> &str {
    path.rfind('/').map_or(path, |slash| &path[slash + 1..])
}

/// The byte index of the closing quote at or after `from`; a double quote skips escapes.
fn closing_quote_index(text: &str, quote: u8, from: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut index = from;
    while index < bytes.len() {
        if quote == b'"' && bytes[index] == b'\\' {
            index += 1;
        } else if bytes[index] == quote {
            return Some(index);
        }
        index += 1;
    }
    None
}

/// `rest.search(/\s#/)`.
fn whitespace_hash_at(rest: &str) -> Option<usize> {
    rest.char_indices()
        .find(|&(index, c)| js::is_ws(c) && rest[index + c.len_utf8()..].starts_with('#'))
        .map(|(index, _)| index)
}

fn is_only_equals(rest: &str) -> bool {
    !rest.is_empty() && rest.bytes().all(|byte| byte == b'=')
}

struct LineResult {
    line: String,
    open_quote: Option<u8>,
}

fn mask_quoted_value(prefix: &str, rest: &str, quote: u8) -> LineResult {
    let Some(end) = closing_quote_index(rest, quote, 1) else {
        return LineResult {
            line: format!("{prefix}{MASK_TEXT}"),
            open_quote: Some(quote),
        };
    };
    if end == 1 {
        return LineResult {
            line: format!("{prefix}{rest}"),
            open_quote: None,
        };
    }
    let tail = &rest[end + 1..];
    let trimmed = tail.trim_start_matches(js::is_ws);
    let kept_tail = if trimmed.len() < tail.len() && trimmed.starts_with('#') {
        tail
    } else {
        ""
    };
    LineResult {
        line: format!("{prefix}{MASK_TEXT}{kept_tail}"),
        open_quote: None,
    }
}

fn mask_pair(prefix: &str, rest: &str) -> LineResult {
    let first = rest.as_bytes().first().copied();
    if rest.is_empty() || (first == Some(b'#') && prefix.ends_with(js::is_ws)) {
        return LineResult {
            line: format!("{prefix}{rest}"),
            open_quote: None,
        };
    }
    if let Some(quote @ (b'"' | b'\'')) = first {
        return mask_quoted_value(prefix, rest, quote);
    }
    let tail = whitespace_hash_at(rest).map_or("", |at| &rest[at..]);
    LineResult {
        line: format!("{prefix}{MASK_TEXT}{tail}"),
        open_quote: None,
    }
}

fn mask_line(line: &str, open_quote: Option<u8>) -> LineResult {
    if let Some(quote) = open_quote {
        let closed = closing_quote_index(line, quote, 0).is_some();
        return LineResult {
            line: MASK_TEXT.to_owned(),
            open_quote: (!closed).then_some(quote),
        };
    }
    let trimmed = js::trim(line);
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return LineResult {
            line: line.to_owned(),
            open_quote: None,
        };
    }
    match PAIR.captures(line) {
        // Base64 padding ("abc==") parses as a key with value "=", which would leak the key part.
        Some(pair) if !is_only_equals(&pair[3]) => mask_pair(&pair[1], &pair[3]),
        _ => LineResult {
            line: MASK_TEXT.to_owned(),
            open_quote: None,
        },
    }
}

/// Hides every value and keeps every key, comment, blank line and line ending. The flag is
/// true when the text changed.
#[must_use]
pub fn mask_env_file_text(text: &str) -> (String, bool) {
    let mut open_quote = None;
    let mut out = String::with_capacity(text.len());
    for (index, part) in js::split_keep_endings(text).into_iter().enumerate() {
        if index % 2 == 1 {
            out.push_str(part);
        } else {
            let result = mask_line(part, open_quote);
            open_quote = result.open_quote;
            out.push_str(&result.line);
        }
    }
    let changed = out != text;
    (out, changed)
}

/// One assignment of env text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvEntry {
    pub name: String,
    pub value: String,
}

struct Pending {
    name: String,
    quote: u8,
    value: String,
}

enum Step {
    None,
    Entry(EnvEntry),
    Pending(Pending),
}

fn unquoted_value(rest: &str) -> &str {
    js::trim(whitespace_hash_at(rest).map_or(rest, |at| &rest[..at]))
}

fn continue_entry(pending: Pending, line: &str) -> Step {
    let end = closing_quote_index(line, pending.quote, 0);
    let value = format!(
        "{}\n{}",
        pending.value,
        end.map_or(line, |end| &line[..end])
    );
    match end {
        None => Step::Pending(Pending { value, ..pending }),
        Some(_) => Step::Entry(EnvEntry {
            name: pending.name,
            value,
        }),
    }
}

fn start_entry(line: &str) -> Step {
    let trimmed = js::trim(line);
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return Step::None;
    }
    let Some(pair) = PAIR.captures(line) else {
        return Step::None;
    };
    let (name, rest) = (pair[2].to_owned(), &pair[3]);
    if is_only_equals(rest) {
        return Step::None;
    }
    let Some(quote @ (b'"' | b'\'')) = rest.as_bytes().first().copied() else {
        return Step::Entry(EnvEntry {
            name,
            value: unquoted_value(rest).to_owned(),
        });
    };
    match closing_quote_index(rest, quote, 1) {
        None => Step::Pending(Pending {
            name,
            quote,
            value: rest[1..].to_owned(),
        }),
        Some(end) => Step::Entry(EnvEntry {
            name,
            value: rest[1..end].to_owned(),
        }),
    }
}

/// The name and value of every assignment in env text, read with the line grammar of
/// [`mask_env_file_text`]; a quoted value that spans lines is joined with "\n" and an
/// unterminated quote runs to the end.
#[must_use]
pub fn parse_env_entries(text: &str) -> Vec<EnvEntry> {
    let mut entries = Vec::new();
    let mut pending: Option<Pending> = None;
    for line in js::split_lines(text) {
        let step = match pending.take() {
            None => start_entry(line),
            Some(open) => continue_entry(open, line),
        };
        match step {
            Step::None => {}
            Step::Entry(entry) => entries.push(entry),
            Step::Pending(open) => pending = Some(open),
        }
    }
    if let Some(open) = pending {
        entries.push(EnvEntry {
            name: open.name,
            value: open.value,
        });
    }
    entries
}

struct LocatedRow<'a> {
    file: &'a str,
    line_start: usize,
}

/// Where the line part starts in a "path:N:line" or "path-N-line" row whose path `accept`s.
fn locate_row_line(row: &str, accept: impl Fn(&str) -> bool) -> Option<LocatedRow<'_>> {
    let mut from = 0;
    while let Some(hit) = ROW_LOCATION.find_at(row, from) {
        if hit.start() > MAX_PATH_LENGTH && js::utf16_len(&row[..hit.start()]) > MAX_PATH_LENGTH {
            return None;
        }
        let file = &row[..hit.start()];
        if accept(file) {
            return Some(LocatedRow {
                file,
                line_start: hit.end(),
            });
        }
        from = hit.start() + 1;
    }
    None
}

fn has_extension(file: &str) -> bool {
    basename(file).contains('.')
}

/// The file and the byte index where the line part starts in a Grep content row.
fn split_grep_row<'a>(row: &'a str, searched: Option<&'a str>) -> (Option<&'a str>, usize) {
    let numbered = NUMBERED_ROW.find(row).map(|hit| hit.end());
    let single = match (searched, numbered) {
        (Some(file), Some(end)) => Some(LocatedRow {
            file,
            line_start: end,
        }),
        _ => None,
    };
    let located = match single {
        Some(row) if has_extension(row.file) => Some(row),
        single => locate_row_line(row, |_| true).or(single),
    };
    located.map_or((None, 0), |located| {
        (Some(located.file), located.line_start)
    })
}

/// Maps the line part of every row of a Grep content string with the file the row came from,
/// keeping each row's prefix, the "--" separators and the line endings.
pub fn map_grep_rows(
    content: &str,
    searched: Option<&str>,
    map: impl Fn(&str, Option<&str>) -> String,
) -> String {
    let mut out = String::with_capacity(content.len());
    for (index, part) in js::split_keep_endings(content).into_iter().enumerate() {
        if index % 2 == 1 || part == "--" {
            out.push_str(part);
        } else {
            let (file, line_start) = split_grep_row(part, searched);
            out.push_str(&part[..line_start]);
            out.push_str(&map(&part[line_start..], file));
        }
    }
    out
}

fn mask_grep_row(row: &str, searched_is_env_file: bool) -> String {
    let line_start = if searched_is_env_file {
        if row == "--" {
            return row.to_owned();
        }
        Some(NUMBERED_ROW.find(row).map_or(0, |hit| hit.end()))
    } else {
        locate_row_line(row, is_env_file).map(|located| located.line_start)
    };
    match line_start {
        None => row.to_owned(),
        Some(start) => format!("{}{}", &row[..start], mask_env_file_text(&row[start..]).0),
    }
}

fn string_field<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a str> {
    value.and_then(|value| value.as_object()?.get(key)?.as_str())
}

/// The replacement result for a Grep in content mode, or `None` when no row of an env file
/// holds anything to hide.
#[must_use]
pub fn mask_env_file_grep(
    tool_name: &str,
    tool_input: Option<&Value>,
    tool_response: Option<&Value>,
) -> Option<Value> {
    let response = tool_response?.as_object()?;
    if tool_name != "Grep" || response.get("mode").and_then(Value::as_str) != Some("content") {
        return None;
    }
    let content = response.get("content")?.as_str()?;
    let searched_is_env_file = string_field(tool_input, "path").is_some_and(is_env_file);
    let masked: String = js::split_keep_endings(content)
        .into_iter()
        .enumerate()
        .map(|(index, part)| {
            if index % 2 == 1 {
                part.to_owned()
            } else {
                mask_grep_row(part, searched_is_env_file)
            }
        })
        .collect();
    if masked == content {
        return None;
    }
    let mut output = response.clone();
    output.insert("content".to_owned(), Value::String(masked));
    Some(Value::Object(output))
}

/// The outcome of the env-file Read rule.
pub enum EnvFileRead {
    /// The content could not be read, so every string leaf is withheld; no later rule runs.
    Withheld(Option<Value>),
    Masked(Value),
}

/// The replacement result for a Read of an env file, or `None` when the call is not one or
/// there is nothing to hide.
#[must_use]
pub fn mask_env_file_read(
    tool_name: &str,
    tool_input: Option<&Value>,
    tool_response: Option<&Value>,
) -> Option<EnvFileRead> {
    if tool_name != "Read" || !string_field(tool_input, "file_path").is_some_and(is_env_file) {
        return None;
    }
    let response = tool_response.and_then(Value::as_object);
    let file = response.and_then(|response| response.get("file")?.as_object());
    let (Some(response), Some(file), Some(content)) = (
        response,
        file,
        file.and_then(|file| file.get("content")?.as_str()),
    ) else {
        let withheld =
            tool_response.map(|value| map_strings(value, &|_| WITHHELD_TEXT.to_owned()).0);
        return Some(EnvFileRead::Withheld(withheld));
    };
    let (masked, changed) = mask_env_file_text(content);
    if !changed {
        return None;
    }
    let mut new_file = file.clone();
    new_file.insert("content".to_owned(), Value::String(masked));
    let mut output = response.clone();
    output.insert("file".to_owned(), Value::Object(new_file));
    Some(EnvFileRead::Masked(Value::Object(output)))
}
