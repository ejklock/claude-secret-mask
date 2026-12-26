import { MASK_TEXT } from "./env-file.js";

const SECRET_WORDS                      = new Set([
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
const SECRET_LAST_WORDS                      = new Set(["key", "keys"]);
const NEVER_SECRET_NAMES                      = new Set(["pwd", "oldpwd"]);

/** Splits on "_", "-", "." and lower-to-upper camelCase boundaries, in lower case. */
function nameWords(name        )                    {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[_.-]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word !== "");
}

function hasSecretWord(words                   )          {
  return words.some((word) => SECRET_WORDS.has(word));
}

/** True for a name with a secret word anywhere, or "key" or "keys" as its last word. */
export function isSecretName(name        )          {
  if (NEVER_SECRET_NAMES.has(name.toLowerCase())) {
    return false;
  }
  const words = nameWords(name);
  const last = words.at(-1);
  return hasSecretWord(words) || (last !== undefined && SECRET_LAST_WORDS.has(last));
}

// A name is only recognized at its start: the lookbehind keeps every scan linear, because a
// match can begin only once per run of name characters.
const NAME = String.raw`(?<![A-Za-z0-9_.-])([A-Za-z0-9_][A-Za-z0-9_.-]{0,100})`;

const UNQUOTED = new RegExp(String.raw`${NAME}=(?!=)([^\s"'\x60,;&|()\[\]{}<>]+)`, "g");

const QUOTED = new RegExp(
  String.raw`${NAME}(["']?[ \t]*[:=][ \t]*)(?:"((?:[^"\\\n]|\\.)+)"|'([^'\n]+)')`,
  "g",
);

// A value ends at its first delimiter or closing quote, so the rest of a secret can follow it.
// These match, right after the value, only where code can go on. They stay out of the patterns
// above: there, the native engine would keep a stack entry per character of the value.
const CODE_AFTER_UNQUOTED =
  /(?:$|[ \t\r\n(\[]|[)\]},;>"'`]{1,16}(?:[.:]?(?:$|[ \t\r\n])|(?<=[)\]}])(?:[:(\[]|\.[A-Za-z_]|[=!]=|->)))/y;
const CODE_AFTER_QUOTED =
  /(?:$|[ \t\r\n>]|[,;:)\]}`](?![A-Za-z0-9_])|\/>|\.(?:$|[ \t\r\n]|[A-Za-z_])|["'](?:$|[ \t\r\n,;)\]}]))/y;

// Four groups of four letters are the shape of a generated app password.
const FOUR_LETTER_GROUPS = "[A-Za-z]{4}(?:-[A-Za-z]{4}){3}";
const THREE_MORE_GROUPS = /(?: [A-Za-z]{4}){3}(?![A-Za-z])/y;

function matchesAt(sticky        , text        , index        )          {
  sticky.lastIndex = index;
  return sticky.test(text);
}

const YAML_SCALAR = new RegExp(
  String.raw`^([ \t]*(?:-[ \t]+)?)([A-Za-z_][A-Za-z0-9_.-]{0,100})(:[ \t]+)([^\s'"$&*!|>{\[#]\S*)([ \t]+#.*)?[ \t\r]*$`,
  "gm",
);

function isReference(value        )          {
  return value.startsWith("$") || value.startsWith("{{");
}

const LITERALS                      = new Set([
  "True", "False", "None", "true", "false", "null", "nil", "undefined",
]);
const LAMBDAS                      = new Set(["lambda", "lambda:"]);

// These names are ordinary in code (a sort key, a JSON field), so a value made of words is shown.
const WORD_VALUE_NAMES                      = new Set(["key", "keys", "sort_keys"]);
const WORDS_MAX_LENGTH = 40;
// A run of 16 letters of one case is the shape of a generated password, so a word stops at 15.
// Each camelCase word after the first has three letters or more, which few random strings have.
const WORD = "(?:[A-Z]{2,15}|[A-Za-z][a-z]{0,14}|[A-Za-z][a-z]{1,14}(?:[A-Z][a-z]{2,14})+)";
const WORDS = new RegExp(`^(?!${FOUR_LETTER_GROUPS}$)_*${WORD}(?:[._-]+${WORD})*_*$`);

function isWordValue(name        , value        )          {
  return WORD_VALUE_NAMES.has(name) && value.length <= WORDS_MAX_LENGTH && WORDS.test(value);
}

/** An unquoted value that reads as code: a literal, a lambda, or plain words. */
function isCodeValue(name        , value        )          {
  return (
    LITERALS.has(value) ||
    isWordValue(name, value) ||
    (LAMBDAS.has(value) && !hasSecretWord(nameWords(name)))
  );
}

/** True when the text from `end` on can follow an unquoted code value, and is no app password. */
function codeFollows(value        , text        , end        )          {
  const isAppPassword =
    value.length === 4 && !LITERALS.has(value) && matchesAt(THREE_MORE_GROUPS, text, end);
  return !isAppPassword && matchesAt(CODE_AFTER_UNQUOTED, text, end);
}

function maskUnquoted(text        )         {
  return text.replace(UNQUOTED, (whole, name        , value        , offset        ) => {
    const isCode = isCodeValue(name, value) && codeFollows(value, text, offset + whole.length);
    return isSecretName(name) && !isReference(value) && !isCode ? `${name}=${MASK_TEXT}` : whole;
  });
}

function maskQuoted(text        )         {
  return text.replace(
    QUOTED,
    (
      whole,
      name        ,
      between        ,
      double                    ,
      single                    ,
      offset        ,
    ) => {
      const value = double ?? single ?? "";
      const isWord =
        isWordValue(name, value) && matchesAt(CODE_AFTER_QUOTED, text, offset + whole.length);
      if (!isSecretName(name) || isReference(value) || isWord) {
        return whole;
      }
      const quote = double === undefined ? "'" : '"';
      return `${name}${between}${quote}${MASK_TEXT}${quote}`;
    },
  );
}

// A type annotation or a statement in source code reads like a YAML scalar: "password: string;".
const TYPE_NAMES                      = new Set([
  "string", "number", "boolean", "bigint", "symbol", "any", "unknown", "never", "object", "void",
  "Buffer", "String", "Number", "Boolean", "Object",
  "str", "int", "float", "bool", "bytes", "dict", "list",
]);

const CODE_EXTENSIONS                      = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "kt", "rb",
  "php", "cs", "swift",
]);

function isCodeFile(file                    )          {
  if (file === undefined) {
    return false;
  }
  const basename = file.slice(file.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  return dot !== -1 && CODE_EXTENSIONS.has(basename.slice(dot + 1).toLowerCase());
}

function isTypeOrStatement(value        )          {
  return value.endsWith(";") || value.endsWith(",") || TYPE_NAMES.has(value);
}

function maskYamlScalars(text        )         {
  return text.replace(
    YAML_SCALAR,
    (whole, lead        , name        , colon        , value        , comment                    ) =>
      isSecretName(name) && !isTypeOrStatement(value) && !isCodeValue(name, value)
        ? `${lead}${name}${colon}${MASK_TEXT}${comment ?? ""}`
        : whole,
  );
}

/**
 * Keeps the name and the operator of a secret-named assignment and hides a literal value:
 * NAME=value, a quoted string after ":" or "=", and a YAML plain scalar line. Empty values and
 * references such as $NAME or {{ name }} are left alone, and so is a value that reads as code:
 * an unquoted literal such as None, an unquoted lambda under a name with no secret word, and plain
 * words under "key", "keys" or "sort_keys". A value cut short by a delimiter or a closing quote is
 * still masked unless what follows can be code. The YAML plain scalar form is skipped for a value
 * that is a type name or ends in ";" or ",", and for a source-code `file`, where it would mask
 * type annotations and property accesses.
 */
export function maskSecretAssignments(text        , file         )         {
  const assignments = maskQuoted(maskUnquoted(text));
  return isCodeFile(file) ? assignments : maskYamlScalars(assignments);
}
