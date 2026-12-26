//! `String.prototype.replace` with a global regex and a callback, over `fancy-regex`, which
//! adds the lookaround the `regex` crate lacks and keeps JavaScript's leftmost-first captures.

use fancy_regex::{Captures, Regex, RegexBuilder};

/// Compiles a pattern written in this crate.
///
/// # Panics
/// When the pattern does not compile: the patterns are constants, so a test catches it.
pub(crate) fn fancy(pattern: &str) -> Regex {
    // JavaScript sets no backtracking limit. The engine's stack stays limited; see `replace_fancy`.
    RegexBuilder::new(pattern)
        .backtrack_limit(usize::MAX)
        .build()
        .unwrap_or_else(|error| panic!("pattern {pattern} does not compile: {error}"))
}

/// Replaces each match with what `replace` returns for it; `None` keeps the match as it was.
///
/// # Panics
/// When the engine gives up on the text, which it does past 1,000,000 stack entries. The text
/// after that point is not masked, so the process must fail and let the Node build answer.
pub(crate) fn replace_fancy(
    regex: &Regex,
    text: &str,
    replace: impl Fn(&Captures<'_, str>) -> Option<String>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for found in regex.captures_iter(text) {
        let caps = found.unwrap_or_else(|error| panic!("the regex engine gave up: {error}"));
        let Some(whole) = caps.get(0) else {
            continue;
        };
        out.push_str(&text[last..whole.start()]);
        match replace(&caps) {
            Some(replacement) => out.push_str(&replacement),
            None => out.push_str(whole.as_str()),
        }
        last = whole.end();
    }
    out.push_str(&text[last..]);
    out
}

#[cfg(test)]
mod tests {
    use crate::secret_assignments::mask_secret_assignments;

    #[test]
    #[should_panic(expected = "the regex engine gave up")]
    fn a_text_the_engine_gives_up_on_is_never_returned_unmasked() {
        let text = format!("foo: {}\npassword: hunter2-fake", "a".repeat(1_000_100));
        drop(mask_secret_assignments(&text, None));
    }
}
