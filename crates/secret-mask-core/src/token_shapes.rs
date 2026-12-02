//! Well-known token shapes, a curated subset of the default rules of gitleaks
//! (<https://github.com/gitleaks/gitleaks>, config/gitleaks.toml, MIT). Every pattern is
//! anchored on a literal prefix and a left boundary, so a scan stays linear.

use crate::regex_util::{fancy, replace_fancy};
use crate::{MASK_TEXT, js};
use fancy_regex::Regex;
use std::sync::LazyLock;

const LEFT: &str = "(?<![A-Za-z0-9_])";

/// A pattern and the capture group holding text that stays; 0 replaces the whole match.
struct TokenShape {
    pattern: Regex,
    keep: usize,
}

/// A JavaScript `i` flag without `u` folds ASCII letters only, so each letter becomes a pair.
fn ascii_case_insensitive(word: &str) -> String {
    word.chars()
        .map(|c| {
            if c.is_ascii_alphabetic() {
                format!("[{}{}]", c.to_ascii_uppercase(), c.to_ascii_lowercase())
            } else {
                c.to_string()
            }
        })
        .collect()
}

static SHAPES: LazyLock<Vec<TokenShape>> = LazyLock::new(|| {
    let ws = js::WS;
    let ci = ascii_case_insensitive;
    let whole = |pattern: String| TokenShape {
        pattern: fancy(&pattern),
        keep: 0,
    };
    vec![
        whole(format!("{LEFT}(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{{16}}")),
        whole(format!("{LEFT}gh[pousr]_[A-Za-z0-9]{{36,}}")),
        whole(format!("{LEFT}github_pat_[A-Za-z0-9_]{{20,}}")),
        whole(format!("{LEFT}glpat-[A-Za-z0-9_-]{{20,}}")),
        whole(format!("{LEFT}xox[baposr]-[A-Za-z0-9-]{{10,}}")),
        whole(r"https://hooks\.slack\.com/services/[A-Za-z0-9/_-]+".to_owned()),
        whole(format!("{LEFT}[sr]k_(?:live|test)_[A-Za-z0-9]{{16,}}")),
        whole(format!("{LEFT}AIza[A-Za-z0-9_-]{{35}}(?![A-Za-z0-9_-])")),
        whole(format!("{LEFT}sk-ant-[A-Za-z0-9_-]{{20,}}")),
        whole(format!("{LEFT}sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{{20,}}")),
        whole(format!("{LEFT}sk-[A-Za-z0-9]{{40,}}")),
        whole(format!("{LEFT}npm_[A-Za-z0-9]{{36,}}")),
        whole(format!(
            r"{LEFT}eyJ[A-Za-z0-9_-]{{10,}}\.eyJ[A-Za-z0-9_-]{{10,}}\.[A-Za-z0-9_-]{{10,}}"
        )),
        // Lazy body with an end-of-text alternative: an unterminated block is masked to the end.
        whole(
            r"-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----(?s:.)*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|\z)"
                .to_owned(),
        ),
        // Only the password of a URL with credentials is hidden.
        TokenShape {
            pattern: fancy(&format!(
                r"(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{{0,30}}://[^{ws}:/@]{{1,100}}:)[^{ws}@/]{{1,256}}(?=@)"
            )),
            keep: 1,
        },
        TokenShape {
            pattern: fancy(&format!(
                r#"({}["']?[ \t]{{0,5}}[:=][ \t]{{0,5}}["']?(?:{}|{}|{})[ \t]{{1,5}})[A-Za-z0-9._~+/=-]{{8,}}"#,
                ci("Authorization"),
                ci("Bearer"),
                ci("Basic"),
                ci("Token"),
            )),
            keep: 1,
        },
    ]
});

/// Replaces each well-known token shape found anywhere in the text; the surrounding text stays.
#[must_use]
pub fn mask_token_shapes(text: &str) -> String {
    let mut out = text.to_owned();
    for shape in SHAPES.iter() {
        out = replace_fancy(&shape.pattern, &out, |caps| {
            let kept = if shape.keep == 0 {
                ""
            } else {
                caps.get(shape.keep).map_or("", |m| m.as_str())
            };
            Some(format!("{kept}{MASK_TEXT}"))
        });
    }
    out
}
