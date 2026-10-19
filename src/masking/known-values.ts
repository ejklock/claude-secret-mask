import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isEnvFile, MASK_TEXT, parseEnvEntries, WITHHELD_TEXT } from "./env-file.ts";
import type { EnvEntry, MaskedText } from "./env-file.ts";
import { isSecretName } from "./secret-assignments.ts";

const SECRET_MIN_LENGTH = 8;
const ANY_NAME_MIN_LENGTH = 16;
const ANY_NAME_MIN_CLASSES = 3;
const MAX_ENV_FILE_BYTES = 1024 * 1024;
const NEVER_KNOWN_NAMES: ReadonlySet<string> = new Set(["pwd", "oldpwd"]);
const PATH_PREFIXES = ["/", "./", "../", "~/"];
// Punctuation of a URL, a host:port or a path; it must not lift such a value to three classes.
const URL_PATH_PUNCTUATION = ":/.-_@";

function isReference(value: string): boolean {
  return value.startsWith("$") || value.startsWith("{{");
}

function classCount(value: string): number {
  const classes = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    [...value].some((char) => !/[A-Za-z0-9]/.test(char) && !URL_PATH_PUNCTUATION.includes(char)),
  ];
  return classes.filter(Boolean).length;
}

function isMixedValue(value: string): boolean {
  return (
    value.length >= ANY_NAME_MIN_LENGTH &&
    !/\s/.test(value) &&
    !value.includes("://") &&
    !PATH_PREFIXES.some((prefix) => value.startsWith(prefix)) &&
    classCount(value) >= ANY_NAME_MIN_CLASSES
  );
}

function isKnownValue({ name, value }: EnvEntry): boolean {
  if (
    value === "" ||
    NEVER_KNOWN_NAMES.has(name.toLowerCase()) ||
    isReference(value) ||
    value.includes(MASK_TEXT) ||
    value.includes(WITHHELD_TEXT) ||
    MASK_TEXT.includes(value) ||
    WITHHELD_TEXT.includes(value)
  ) {
    return false;
  }
  return (isSecretName(name) && value.length >= SECRET_MIN_LENGTH) || isMixedValue(value);
}

/**
 * The values worth hiding wherever they appear: a secret-named value of 8 or more characters,
 * or any value of 16 or more characters that mixes three character classes and is not a
 * URL, a path or prose. References and text already in a notice are never selected.
 * Duplicates collapse; the longest value comes first.
 */
export function selectKnownValues(entries: readonly EnvEntry[]): readonly string[] {
  const values = new Set(entries.filter(isKnownValue).map((entry) => entry.value));
  return [...values].sort((a, b) => b.length - a.length);
}

/** Replaces every literal occurrence of each value, in the given order. */
export function maskKnownValues(text: string, values: readonly string[]): MaskedText {
  let masked = text;
  for (const value of values) {
    if (value !== "" && masked.includes(value)) {
      masked = masked.split(value).join(MASK_TEXT);
    }
  }
  return { text: masked, changed: masked !== text };
}

function readHead(path: string): string | undefined {
  try {
    if (!statSync(path).isFile()) {
      return undefined;
    }
    const fd = openSync(path, "r");
    try {
      const buffer = Buffer.alloc(MAX_ENV_FILE_BYTES);
      const length = readSync(fd, buffer, 0, buffer.length, 0);
      return buffer.toString("utf8", 0, length);
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

function envFileNames(cwd: string): readonly string[] {
  try {
    return readdirSync(cwd).filter(isEnvFile);
  } catch {
    return [];
  }
}

function withLines(entry: EnvEntry): readonly EnvEntry[] {
  const lines = entry.value
    .split(/\r?\n/)
    .filter((line) => entry.value.includes("\n") && line.length >= SECRET_MIN_LENGTH);
  return [entry, ...lines.map((value) => ({ name: entry.name, value }))];
}

/**
 * The candidate values of a project: every env file directly inside `cwd` and the given
 * environment, selected. It never throws; an unreadable file or directory contributes nothing.
 */
export function loadKnownValues(
  cwd: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const fromEnv = Object.entries(env).flatMap(([name, value]): EnvEntry[] =>
    value === undefined ? [] : [{ name, value }],
  );
  const fromFiles =
    cwd !== undefined && isAbsolute(cwd)
      ? envFileNames(cwd).flatMap((file) => {
          const text = readHead(join(cwd, file));
          return text === undefined ? [] : parseEnvEntries(text).flatMap(withLines);
        })
      : [];
  return selectKnownValues([...fromFiles, ...fromEnv]);
}
