//! The masking rules of the secret-mask hook, ported from the TypeScript sources in `src/`
//! with the same output, byte for byte.

pub mod env_command;
pub mod env_file;
pub mod js;
pub mod known_values;
mod regex_util;
pub mod secret_assignments;
pub mod strings;
pub mod token_shapes;

use env_file::{EnvFileRead, map_grep_rows, mask_env_file_grep, mask_env_file_read};
use serde_json::Value;
use strings::map_strings;

pub const MASK_TEXT: &str = "[MASKED by secret-mask: original value hidden for security]";
pub const WITHHELD_TEXT: &str =
    "[WITHHELD by secret-mask: this output could not be checked, so it was hidden for security]";

/// The parts of a `PostToolUse` event the rules read. An absent field is `None`, unlike `null`.
pub struct ToolCall {
    pub tool_name: String,
    pub tool_input: Option<Value>,
    pub tool_response: Option<Value>,
    pub cwd: Option<String>,
}

/// A replacement for the tool result; `None` inside stands for JavaScript's `undefined`.
pub struct Replacement {
    pub output: Option<Value>,
}

const TEXT_TOOLS: &[&str] = &["Read", "Bash", "Grep"];

/// Runs `rule` over the text between notices, so a mask is never masked again.
fn outside_notices(text: &str, rule: &dyn Fn(&str) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    loop {
        let next = [MASK_TEXT, WITHHELD_TEXT]
            .iter()
            .filter_map(|notice| rest.find(notice).map(|at| (at, notice.len())))
            .min_by_key(|&(at, _)| at);
        let Some((at, len)) = next else {
            out.push_str(&rule(rest));
            return out;
        };
        out.push_str(&rule(&rest[..at]));
        out.push_str(&rest[at..at + len]);
        rest = &rest[at + len..];
    }
}

/// The rules that read the text alone, the known values first, each outside the notices.
fn apply_text_only_rules(text: &str, known_values: &[String]) -> String {
    let known = outside_notices(text, &|part| {
        known_values::mask_known_values(part, known_values)
    });
    outside_notices(&known, &token_shapes::mask_token_shapes)
}

fn apply_file_rules(text: &str, file: Option<&str>) -> String {
    outside_notices(text, &|part| {
        secret_assignments::mask_secret_assignments(part, file)
    })
}

fn mask_text(text: &str, file: Option<&str>, known_values: &[String]) -> String {
    apply_file_rules(&apply_text_only_rules(text, known_values), file)
}

fn string_field<'a>(value: Option<&'a Value>, key: &str) -> Option<&'a str> {
    value.and_then(|value| value.as_object()?.get(key)?.as_str())
}

/// Grep content is masked row by row with each row's file; every other string has no file.
fn mask_grep_result(
    output: Option<&Value>,
    tool_input: Option<&Value>,
    known_values: &[String],
) -> Option<(Option<Value>, bool)> {
    let record = output?.as_object()?;
    if record.get("mode").and_then(Value::as_str) != Some("content") {
        return None;
    }
    let content = record.get("content")?.as_str()?;
    let mut emptied = record.clone();
    emptied.insert("content".to_owned(), Value::String(String::new()));
    let (others, others_changed) = map_strings(&Value::Object(emptied), &|text| {
        mask_text(text, None, known_values)
    });
    let rows = map_grep_rows(
        &apply_text_only_rules(content, known_values),
        string_field(tool_input, "path"),
        apply_file_rules,
    );
    let changed = others_changed || rows != content;
    let mut value = match others {
        Value::Object(map) => map,
        _ => record.clone(),
    };
    value.insert("content".to_owned(), Value::String(rows));
    Some((Some(Value::Object(value)), changed))
}

fn mask_text_result(
    call: &ToolCall,
    output: Option<&Value>,
    known_values: &[String],
) -> (Option<Value>, bool) {
    if call.tool_name == "Grep"
        && let Some(result) = mask_grep_result(output, call.tool_input.as_ref(), known_values)
    {
        return result;
    }
    let file = if call.tool_name == "Read" {
        string_field(call.tool_input.as_ref(), "file_path")
    } else {
        None
    };
    match output {
        None => (None, false),
        Some(value) => {
            let (mapped, changed) = map_strings(value, &|text| mask_text(text, file, known_values));
            (Some(mapped), changed)
        }
    }
}

/// Runs every applicable rule in order: the env-file Read rule, the env-file Grep rule, the
/// env-file Bash command rule, then the text rules over every string leaf. `None` when there
/// is nothing to hide; a withheld env-file Read is final.
#[must_use]
pub fn mask_tool_result(call: &ToolCall, known_values: &[String]) -> Option<Replacement> {
    let read = mask_env_file_read(
        &call.tool_name,
        call.tool_input.as_ref(),
        call.tool_response.as_ref(),
    );
    let (mut output, mut changed) = match read {
        Some(EnvFileRead::Withheld(output)) => return Some(Replacement { output }),
        Some(EnvFileRead::Masked(output)) => (Some(output), true),
        None => (call.tool_response.clone(), false),
    };
    if let Some(grep) =
        mask_env_file_grep(&call.tool_name, call.tool_input.as_ref(), output.as_ref())
    {
        output = Some(grep);
        changed = true;
    }
    if call.tool_name == "Bash"
        && let Some(command) =
            env_command::mask_env_command_output(call.tool_input.as_ref(), output.as_ref())
    {
        output = Some(command);
        changed = true;
    }
    if TEXT_TOOLS.contains(&call.tool_name.as_str()) {
        let (text, text_changed) = mask_text_result(call, output.as_ref(), known_values);
        if text_changed {
            output = text;
            changed = true;
        }
    }
    changed.then_some(Replacement { output })
}

/// Reads a JSON event with no nesting limit; the caller provides the stack depth needs.
/// A lone UTF-16 surrogate escape, which a Rust string cannot hold, reads as U+FFFD.
fn parse_event(input: &str) -> Option<Value> {
    let text = if input.contains("\\u") {
        std::borrow::Cow::Owned(replace_lone_surrogates(input))
    } else {
        std::borrow::Cow::Borrowed(input)
    };
    let mut deserializer = serde_json::Deserializer::from_str(&text);
    deserializer.disable_recursion_limit();
    let value = serde::Deserialize::deserialize(&mut deserializer).ok()?;
    deserializer.end().ok()?;
    Some(value)
}

fn surrogate_escape(text: &str, at: usize) -> Option<u16> {
    let hex = text.get(at..at + 6)?.strip_prefix("\\u")?;
    u16::from_str_radix(hex, 16)
        .ok()
        .filter(|unit| (0xD800..=0xDFFF).contains(unit))
}

/// Replaces each `\uD800`-`\uDFFF` escape that is not half of a high-low pair with `�`.
/// Every other escape, `\\u` included, is copied as written.
fn replace_lone_surrogates(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut index = 0;
    while let Some(offset) = input[index..].find('\\') {
        let at = index + offset;
        out.push_str(&input[index..at]);
        let high = surrogate_escape(input, at).filter(|unit| *unit < 0xDC00);
        let low_next = surrogate_escape(input, at + 6).filter(|unit| *unit >= 0xDC00);
        if high.is_some() && low_next.is_some() {
            out.push_str(&input[at..at + 12]);
            index = at + 12;
        } else if surrogate_escape(input, at).is_some() {
            out.push_str("\\uFFFD");
            index = at + 6;
        } else {
            let escaped = input[at + 1..].chars().next().map_or(0, char::len_utf8);
            out.push_str(&input[at..at + 1 + escaped]);
            index = at + 1 + escaped;
        }
    }
    out.push_str(&input[index..]);
    out
}

/// The hook's answer to one event: the text for stdout, or the message for stderr when the
/// input is not a JSON object with a string `tool_name`.
///
/// # Errors
/// The stderr message, for an input the hook cannot read.
pub fn run_hook(input: &str, env: Vec<(String, String)>) -> Result<String, &'static str> {
    const BAD_INPUT: &str =
        "secret-mask: hook input is not a JSON object with a string tool_name\n";
    let parsed = parse_event(input).ok_or(BAD_INPUT)?;
    let Value::Object(mut event) = parsed else {
        return Err(BAD_INPUT);
    };
    let Some(Value::String(tool_name)) = event.get("tool_name").cloned() else {
        return Err(BAD_INPUT);
    };
    let cwd = event.get("cwd").and_then(Value::as_str).map(str::to_owned);
    let call = ToolCall {
        tool_name,
        tool_input: event.remove("tool_input"),
        tool_response: event.remove("tool_response"),
        cwd,
    };
    let known = known_values::load_known_values(call.cwd.as_deref(), env);
    let Some(replacement) = mask_tool_result(&call, &known) else {
        return Ok(String::new());
    };
    let mut answer = String::from(r#"{"hookSpecificOutput":{"hookEventName":"PostToolUse""#);
    if let Some(output) = replacement.output {
        answer.push_str(r#","updatedToolOutput":"#);
        answer.push_str(&js::stringify(&output));
    }
    answer.push_str("}}");
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::{MASK_TEXT, run_hook};

    #[test]
    fn an_input_that_is_not_an_event_is_refused() {
        for input in ["not json", "[]", "null", r#"{"tool_name":5}"#, "{}"] {
            assert_eq!(
                run_hook(input, Vec::new()),
                Err("secret-mask: hook input is not a JSON object with a string tool_name\n"),
                "{input}"
            );
        }
    }

    #[test]
    fn an_event_nested_200_levels_deep_is_read_and_masked() {
        let (open, close) = ("[".repeat(200), "]".repeat(200));
        let event = format!(
            r#"{{"tool_name":"Bash","tool_input":{{"command":"x"}},"tool_response":{{"stdout":{open}"DB_PASSWORD=fake-deep-1"{close}}}}}"#
        );
        let expected = format!(
            r#"{{"hookSpecificOutput":{{"hookEventName":"PostToolUse","updatedToolOutput":{{"stdout":{open}"DB_PASSWORD={MASK_TEXT}"{close}}}}}}}"#
        );
        assert_eq!(run_hook(&event, Vec::new()), Ok(expected));
    }

    #[test]
    fn a_lone_surrogate_reads_as_the_replacement_character() {
        let event = r#"{"tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":"\ud800 \udc00 😀 \\ud800 DB_PASSWORD=fake-lone-1"}}"#;
        let expected = format!(
            "{{\"hookSpecificOutput\":{{\"hookEventName\":\"PostToolUse\",\"updatedToolOutput\":{{\"stdout\":\"\u{FFFD} \u{FFFD} \u{1F600} \\\\ud800 DB_PASSWORD={MASK_TEXT}\"}}}}}}"
        );
        assert_eq!(run_hook(event, Vec::new()), Ok(expected));
    }

    #[test]
    fn a_result_with_nothing_to_hide_gets_no_answer() {
        let event = r#"{"tool_name":"Bash","tool_input":{"command":"ls"},"tool_response":{"stdout":"a\nb"}}"#;
        assert_eq!(run_hook(event, Vec::new()), Ok(String::new()));
    }

    #[test]
    fn a_read_of_an_env_file_keeps_keys_and_comments() {
        let event = r##"{"tool_name":"Read","tool_input":{"file_path":"/p/.env"},"tool_response":{"file":{"content":"# c\nDB_PASSWORD=fake-1 # note\nEMPTY="}}}"##;
        let expected = format!(
            r##"{{"hookSpecificOutput":{{"hookEventName":"PostToolUse","updatedToolOutput":{{"file":{{"content":"# c\nDB_PASSWORD={MASK_TEXT} # note\nEMPTY="}}}}}}}}"##
        );
        assert_eq!(run_hook(event, Vec::new()), Ok(expected));
    }

    #[test]
    fn a_secret_value_of_the_environment_is_hidden_anywhere() {
        let event = r#"{"tool_name":"Bash","tool_input":{"command":"x"},"tool_response":{"stdout":"got fake-env-value-1"}}"#;
        let env = vec![("SERVICE_TOKEN".to_owned(), "fake-env-value-1".to_owned())];
        let expected = format!(
            r#"{{"hookSpecificOutput":{{"hookEventName":"PostToolUse","updatedToolOutput":{{"stdout":"got {MASK_TEXT}"}}}}}}"#
        );
        assert_eq!(run_hook(event, env), Ok(expected));
    }
}
