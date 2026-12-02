import { MASK_TEXT } from "./env-file.js";

// A curated subset of the default rules of gitleaks (https://github.com/gitleaks/gitleaks,
// config/gitleaks.toml, MIT). Every pattern is anchored on a literal prefix and a left boundary,
// so a scan starts at most once per run of identifier characters and stays linear.
const LEFT = String.raw`(?<![A-Za-z0-9_])`;

                                                                      

/** `keep` is the capture group holding text that stays; 0 replaces the whole match. */
const SHAPES                        = [
  { pattern: new RegExp(`${LEFT}(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}gh[pousr]_[A-Za-z0-9]{36,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}github_pat_[A-Za-z0-9_]{20,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}glpat-[A-Za-z0-9_-]{20,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}xox[baposr]-[A-Za-z0-9-]{10,}`, "g"), keep: 0 },
  { pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g, keep: 0 },
  { pattern: new RegExp(`${LEFT}[sr]k_(?:live|test)_[A-Za-z0-9]{16,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}AIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}sk-ant-[A-Za-z0-9_-]{20,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}sk-[A-Za-z0-9]{40,}`, "g"), keep: 0 },
  { pattern: new RegExp(`${LEFT}npm_[A-Za-z0-9]{36,}`, "g"), keep: 0 },
  {
    pattern: new RegExp(
      `${LEFT}eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`,
      "g",
    ),
    keep: 0,
  },
  // Lazy body with an end-of-string alternative: an unterminated block is masked to the end.
  {
    pattern: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g,
    keep: 0,
  },
  // Only the password of scheme://user:password@host is hidden.
  {
    pattern: /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/[^\s:/@]{1,100}:)[^\s@/]{1,256}(?=@)/g,
    keep: 1,
  },
  {
    pattern:
      /(Authorization["']?[ \t]{0,5}[:=][ \t]{0,5}["']?(?:Bearer|Basic|Token)[ \t]{1,5})[A-Za-z0-9._~+/=-]{8,}/gi,
    keep: 1,
  },
];

/** Replaces each well-known token shape found anywhere in the text; the surrounding text stays. */
export function maskTokenShapes(text        )         {
  let out = text;
  for (const { pattern, keep } of SHAPES) {
    out = out.replace(pattern, (...args           ) => {
      const kept = keep === 0 ? "" : args[keep];
      return `${typeof kept === "string" ? kept : ""}${MASK_TEXT}`;
    });
  }
  return out;
}
