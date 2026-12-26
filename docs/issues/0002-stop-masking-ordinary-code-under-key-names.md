---
type: Issue
title: Stop masking ordinary code under key names
description: The hook leaves ordinary code such as key=len and sort_keys=True visible, and keeps hiding values that can be a secret.
status: closed
timestamp: 2026-12-26T14:58:19Z
---

## 0002. Stop masking ordinary code under key names

The secret-named assignment rule hid the value of every name that ends in `key`, so ordinary code came back masked: `sorted(hits, key=lambda h: h[0])`, `sort_keys=True`, `max(xs, key=len)`, `{"key":"section"}`. An agent that reads masked code can write the mask into a file, which breaks it.

### Scope

- `src/masking/secret-assignments.ts` and its port `crates/secret-mask-core/src/secret_assignments.rs` leave a value that is plainly code visible, in the `NAME=value`, quoted and YAML forms.
- `crates/secret-mask-core/src/regex_util.rs` makes the binary exit with an error when its regex engine gives up, instead of returning the rest of the text unmasked.
- Kept: which names are secret-named (`isSecretName`, which the known-values rule also uses), token shapes, known values and the env-file rules.

### Decision

The owner chose to show plain words everywhere for three names (2026-12-26):

- For the exact names `key`, `keys` and `sort_keys`, a value made only of words, with no digit, stays visible in Read, Bash and Grep, quoted or not. The accepted cost: a real password made only of letters reaches the model, such as `{"key":"letmein"}` or a random `key=xkqzpwvb` of up to 15 lower-case letters. The owner confirmed it with that cost stated (2026-12-26). In camelCase every word after the first has at least three letters, which lets 5% of random 8-letter mixed-case passwords through instead of 17% and hides no value the standard library uses.
- An unquoted language literal (`True`, `None`, `null` and similar) stays visible under any name, and an unquoted `lambda` under a name that is secret only for ending in `key` or `keys`. A value equal to its own name gets no exemption: `password=password` and `api_key=api_key` are real defaults.
- A value ends at its first delimiter or closing quote, so the exemption holds only where what follows can be code. `key=word&2x9Q` stays masked. A space, an opening bracket, or an operator after a closing bracket cannot be told from `key=lambda h`, `key=itemgetter(1)` and `max(xs, key=len).name`, so `key=word 2x9Q` is shown whole.
- Four groups of four letters are the shape of a generated app password. Joined by "-" they stay masked; unquoted and joined by spaces, the first group stays masked, as before.

- What follows a value is checked outside the regex that finds it, and the binary exits with an error when its regex engine gives up, so Node answers (owner, 2026-12-26). `fancy-regex` stops at 1,000,000 stack entries; with the check inside the regex, a value of 501,000 characters used them up and every later secret passed unmasked. A YAML line of a million characters already did that in v0.2.0. Not taken: the same check without the error exit, which leaves the YAML case open; showing only literals and `lambda`; dropping the change and refusing a write that holds the mask.

Over 638 uses of the three names in the Python 3.15 library directory, installed packages included, and this repository's own scripts, measured with a prototype of each rule:

| Option not taken | Why not |
|---|---|
| Plain words only in source-code files, unquoted | Shows 425 of 638; Bash output and JSON stay masked. |
| Only literals, `lambda` and a value equal to its name | Shows 196 of 638; `key=len` stays masked. |
| Keep the rule and refuse a write that holds the mask | Reads of code stay masked. |

The prototype of the chosen option showed 541 of 638. Over the `.py` files under 400 kB of that directory the shipped rule leaves 293 masks where the earlier rule left 837, and no file gains one.

### Acceptance

- A1 — The code cases above come back unchanged. Under the three names a quoted value with a digit or a space stays masked, and so does an unquoted one with a digit or with 16 or more letters of one case in a row. A word followed by text that cannot be code stays masked: `node --test tests/secret-assignments.test.ts`.
- A2 — `password`, `token`, `api_key` and `STRIPE_KEY` with a plain word, their own name included, stay masked: the same command.
- A3 — The binary and `dist/hook.js` agree on these cases, on a run of a million closing marks and on values of a million characters: `node --test tests/parity.test.ts`.
- A4 — Hostile text under `key` is masked in under 500 ms on Node: `node --test tests/token-shapes.test.ts`.
- A5 — When the binary's regex engine gives up, the shim still answers with the secret hidden, up to 8,000,000 characters in one quoted string on one line; past about 8.4 million Node gives up too and the result passes unmasked: `node --test tests/shim.test.ts`.
