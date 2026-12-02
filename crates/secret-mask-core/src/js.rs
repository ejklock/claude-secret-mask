//! The JavaScript semantics the masking rules were written against, so the port gives the
//! same bytes: the `\s` set, `String.prototype.trim`, `.length` in UTF-16 units, the line
//! split of `/(\r?\n)/`, and `JSON.stringify` (property order and number text).

use serde_json::{Map, Value};
use std::fmt::Write as _;

/// The class body of the JavaScript `\s`: `WhiteSpace` plus `LineTerminator`. Unlike the Rust
/// regex `\s`, it holds U+FEFF and leaves out U+0085.
pub const WS: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// The class body of the JavaScript `LineTerminator`: what `.` never matches and what `^` and
/// `$` see as a line edge in multiline mode.
pub const LT: &str = r"\n\r\x{2028}\x{2029}";

/// True for a character in the JavaScript `\s` set.
#[must_use]
pub fn is_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// `String.prototype.trim`.
#[must_use]
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_ws)
}

/// `String.prototype.length`: the count of UTF-16 code units.
#[must_use]
pub fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// `text.split(/(\r?\n)/)`: the lines at even indexes, the line endings at odd ones.
#[must_use]
pub fn split_keep_endings(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0;
    for (index, &byte) in bytes.iter().enumerate() {
        if byte == b'\n' {
            let end = if index > start && bytes[index - 1] == b'\r' {
                index - 1
            } else {
                index
            };
            parts.push(&text[start..end]);
            parts.push(&text[end..=index]);
            start = index + 1;
        }
    }
    parts.push(&text[start..]);
    parts
}

/// `text.split(/\r?\n/)`.
#[must_use]
pub fn split_lines(text: &str) -> Vec<&str> {
    split_keep_endings(text).into_iter().step_by(2).collect()
}

/// `JSON.stringify(value)` for a value that came from `JSON.parse`.
#[must_use]
pub fn stringify(value: &Value) -> String {
    let mut out = String::new();
    write_value(value, &mut out);
    out
}

fn write_value(value: &Value, out: &mut String) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
        Value::Number(number) => write_number(&number.to_string(), out),
        Value::String(text) => write_string(text, out),
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_value(item, out);
            }
            out.push(']');
        }
        Value::Object(map) => write_object(map, out),
    }
}

/// A number is held as its source text; JavaScript reads it as a double and prints that.
fn write_number(text: &str, out: &mut String) {
    let parsed = text.parse::<f64>().unwrap_or(f64::NAN);
    if !parsed.is_finite() {
        out.push_str("null");
    } else if parsed == 0.0 {
        out.push('0');
    } else {
        out.push_str(ryu_js::Buffer::new().format_finite(parsed));
    }
}

fn write_string(text: &str, out: &mut String) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if u32::from(c) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", u32::from(c));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// The array index a key names, as JavaScript orders such keys first and ascending.
fn array_index(key: &str) -> Option<u32> {
    let canonical = key == "0" || (!key.starts_with('0') && !key.is_empty());
    if !canonical || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|&index| index != u32::MAX)
}

fn write_object(map: &Map<String, Value>, out: &mut String) {
    let mut indexed: Vec<(u32, &String, &Value)> = map
        .iter()
        .filter_map(|(key, value)| array_index(key).map(|index| (index, key, value)))
        .collect();
    indexed.sort_by_key(|&(index, _, _)| index);
    let named = map.iter().filter(|(key, _)| array_index(key).is_none());
    let ordered = indexed
        .into_iter()
        .map(|(_, key, value)| (key, value))
        .chain(named);
    out.push('{');
    for (position, (key, value)) in ordered.enumerate() {
        if position > 0 {
            out.push(',');
        }
        write_string(key, out);
        out.push(':');
        write_value(value, out);
    }
    out.push('}');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round_trip(json: &str) -> String {
        stringify(&serde_json::from_str(json).expect("valid JSON"))
    }

    // Expected texts are what JSON.stringify(JSON.parse(input)) prints in a JavaScript engine.
    #[test]
    fn numbers_print_as_javascript_doubles() {
        assert_eq!(
            round_trip("[1.0,1.50,1e2,-0,0.0,1e21,1e-7,123456789012345678901,1e400]"),
            "[1,1.5,100,0,0,1e+21,1e-7,123456789012345680000,null]"
        );
    }

    #[test]
    fn array_index_keys_come_first_and_ascending() {
        assert_eq!(
            round_trip(r#"{"b":1,"10":2,"2":3,"01":4,"4294967295":5,"a":6}"#),
            r#"{"2":3,"10":2,"b":1,"01":4,"4294967295":5,"a":6}"#
        );
    }

    #[test]
    fn a_duplicate_key_keeps_its_first_place_and_last_value() {
        assert_eq!(round_trip(r#"{"a":1,"b":2,"a":3}"#), r#"{"a":3,"b":2}"#);
    }

    #[test]
    fn strings_escape_as_javascript_does() {
        assert_eq!(
            round_trip(r#"["\u0001\b\f\n\r\t\"\\/\u007f é"]"#),
            "[\"\\u0001\\b\\f\\n\\r\\t\\\"\\\\/\u{7f}\u{2028}é\"]"
        );
    }

    #[test]
    fn whitespace_is_the_javascript_set() {
        assert!(is_ws('\u{FEFF}'));
        assert!(!is_ws('\u{85}'));
        assert_eq!(trim("\u{FEFF} a \u{3000}"), "a");
    }

    #[test]
    fn lengths_count_utf16_units() {
        assert_eq!(utf16_len("aé😀"), 4);
    }

    #[test]
    fn lines_split_on_lf_and_crlf_only() {
        assert_eq!(
            split_keep_endings("a\r\nb\rc\nd"),
            vec!["a", "\r\n", "b\rc", "\n", "d"]
        );
        assert_eq!(split_keep_endings("\r\r\n"), vec!["\r", "\r\n", ""]);
        assert_eq!(split_lines(""), vec![""]);
    }
}
