//! `String.prototype.replace` with a global regex and a callback, over `fancy-regex`, which
//! adds the lookaround the `regex` crate lacks and keeps JavaScript's leftmost-first captures.

use fancy_regex::{Captures, Regex, RegexBuilder};

/// Compiles a pattern written in this crate.
///
/// # Panics
/// When the pattern does not compile: the patterns are constants, so a test catches it.
pub(crate) fn fancy(pattern: &str) -> Regex {
    // JavaScript sets no backtracking limit, so a match it finds is never given up here.
    RegexBuilder::new(pattern)
        .backtrack_limit(usize::MAX)
        .build()
        .unwrap_or_else(|error| panic!("pattern {pattern} does not compile: {error}"))
}

/// Replaces each match with what `replace` returns for it; `None` keeps the match as it was.
pub(crate) fn replace_fancy(
    regex: &Regex,
    text: &str,
    replace: impl Fn(&Captures<'_, str>) -> Option<String>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for caps in regex.captures_iter(text).map_while(Result::ok) {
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
