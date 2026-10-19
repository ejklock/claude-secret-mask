import { MASK_TEXT } from "./env-file.ts";

const SECRET_WORDS: ReadonlySet<string> = new Set([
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
]);
const SECRET_LAST_WORDS: ReadonlySet<string> = new Set(["key", "keys"]);
const NEVER_SECRET_NAMES: ReadonlySet<string> = new Set(["pwd", "oldpwd"]);

/** Splits on "_", "-", "." and lower-to-upper camelCase boundaries; comparison is case-insensitive. */
export function isSecretName(name: string): boolean {
  const lower = name.toLowerCase();
  if (NEVER_SECRET_NAMES.has(lower)) {
    return false;
  }
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[_.-]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word !== "");
  const last = words[words.length - 1];
  return (
    words.some((word) => SECRET_WORDS.has(word)) ||
    (last !== undefined && SECRET_LAST_WORDS.has(last))
  );
}

// A name is only recognized at its start: the lookbehind keeps every scan linear, because a
// match can begin only once per run of name characters.
const NAME = String.raw`(?<![A-Za-z0-9_.-])([A-Za-z0-9_][A-Za-z0-9_.-]{0,100})`;

const UNQUOTED = new RegExp(String.raw`${NAME}=(?!=)([^\s"'` + "`" + String.raw`,;&|()\[\]{}<>]+)`, "g");

const QUOTED = new RegExp(
  String.raw`${NAME}(["']?[ \t]*[:=][ \t]*)(?:"((?:[^"\\\n]|\\.)+)"|'([^'\n]+)')`,
  "g",
);

const YAML_SCALAR = new RegExp(
  String.raw`^([ \t]*(?:-[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]{0,100})(:[ \t]+)([^\s'"$&*!|>{\[#]\S*)([ \t]+#.*)?[ \t\r]*$`,
  "gm",
);

function isReference(value: string): boolean {
  return value.startsWith("$") || value.startsWith("{{");
}

function maskUnquoted(text: string): string {
  return text.replace(UNQUOTED, (whole, name: string, value: string) =>
    isSecretName(name) && !isReference(value) ? `${name}=${MASK_TEXT}` : whole,
  );
}

function maskQuoted(text: string): string {
  return text.replace(
    QUOTED,
    (whole, name: string, between: string, double: string | undefined, single: string | undefined) => {
      const value = double ?? single ?? "";
      if (!isSecretName(name) || isReference(value)) {
        return whole;
      }
      const quote = double === undefined ? "'" : '"';
      return `${name}${between}${quote}${MASK_TEXT}${quote}`;
    },
  );
}

// A type annotation or a statement in source code reads like a YAML scalar: "password: string;".
const TYPE_NAMES: ReadonlySet<string> = new Set([
  "string", "number", "boolean", "bigint", "symbol", "any", "unknown", "never", "object", "void",
  "Buffer", "String", "Number", "Boolean", "Object",
  "str", "int", "float", "bool", "bytes", "dict", "list",
]);

const CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "kt", "rb",
  "php", "cs", "swift",
]);

function isCodeFile(file: string | undefined): boolean {
  if (file === undefined) {
    return false;
  }
  const basename = file.slice(file.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  return dot !== -1 && CODE_EXTENSIONS.has(basename.slice(dot + 1).toLowerCase());
}

function isTypeOrStatement(value: string): boolean {
  return value.endsWith(";") || value.endsWith(",") || TYPE_NAMES.has(value);
}

function maskYamlScalars(text: string): string {
  return text.replace(
    YAML_SCALAR,
    (whole, lead: string, name: string, colon: string, value: string, comment: string | undefined) =>
      isSecretName(name) && !isTypeOrStatement(value)
        ? `${lead}${name}${colon}${MASK_TEXT}${comment ?? ""}`
        : whole,
  );
}

/**
 * Keeps the name and the operator of a secret-named assignment and hides a literal value:
 * NAME=value, a quoted string after ":" or "=", and a YAML plain scalar line. Empty values and
 * references such as $NAME or {{ name }} are left alone. The YAML plain scalar form is skipped
 * for a value that is a type name or ends in ";" or ",", and for a source-code `file`, where it
 * would mask type annotations and property accesses.
 */
export function maskSecretAssignments(text: string, file?: string): string {
  const assignments = maskQuoted(maskUnquoted(text));
  return isCodeFile(file) ? assignments : maskYamlScalars(assignments);
}
