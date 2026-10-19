export const MASK_TEXT = "[MASKED by secret-mask: original value hidden for security]";
export const WITHHELD_TEXT =
  "[WITHHELD by secret-mask: this output could not be checked, so it was hidden for security]";

export type MaskedText = { readonly text: string; readonly changed: boolean };

type Quote = '"' | "'";

const PAIR = /^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*)(.*)$/;
const COMMENT_AFTER_VALUE = /^\s+#/;

/** An env file is named by its basename alone; the target of a symlink is never consulted. */
export function isEnvFile(filePath: string): boolean {
  const basename = filePath.slice(filePath.lastIndexOf("/") + 1);
  return basename === ".env" || basename.startsWith(".env.");
}

function closingQuoteIndex(text: string, quote: Quote, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (quote === '"' && text[i] === "\\") {
      i++;
    } else if (text[i] === quote) {
      return i;
    }
  }
  return -1;
}

type LineResult = { readonly line: string; readonly openQuote: Quote | undefined };

function maskQuotedValue(prefix: string, rest: string, quote: Quote): LineResult {
  const end = closingQuoteIndex(rest, quote, 1);
  if (end === -1) {
    return { line: prefix + MASK_TEXT, openQuote: quote };
  }
  if (end === 1) {
    return { line: prefix + rest, openQuote: undefined };
  }
  const tail = rest.slice(end + 1);
  const keptTail = COMMENT_AFTER_VALUE.test(tail) ? tail : "";
  return { line: prefix + MASK_TEXT + keptTail, openQuote: undefined };
}

function maskUnquotedValue(prefix: string, rest: string): LineResult {
  const commentAt = rest.search(/\s#/);
  const tail = commentAt === -1 ? "" : rest.slice(commentAt);
  return { line: prefix + MASK_TEXT + tail, openQuote: undefined };
}

function maskPair(prefix: string, rest: string): LineResult {
  const first = rest[0];
  if (rest === "" || (first === "#" && /\s$/.test(prefix))) {
    return { line: prefix + rest, openQuote: undefined };
  }
  if (first === '"' || first === "'") {
    return maskQuotedValue(prefix, rest, first);
  }
  return maskUnquotedValue(prefix, rest);
}

function maskLine(line: string, openQuote: Quote | undefined): LineResult {
  if (openQuote !== undefined) {
    const closed = closingQuoteIndex(line, openQuote, 0) !== -1;
    return { line: MASK_TEXT, openQuote: closed ? undefined : openQuote };
  }
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) {
    return { line, openQuote: undefined };
  }
  const pair = PAIR.exec(line);
  // Base64 padding ("abc==") parses as a key with value "=", which would leak the key part.
  if (pair === null || /^=+$/.test(pair[2] ?? "")) {
    return { line: MASK_TEXT, openQuote: undefined };
  }
  return maskPair(pair[1] ?? "", pair[2] ?? "");
}

/** Hides every value and keeps every key, comment, blank line and line ending. */
export function maskEnvFileText(text: string): MaskedText {
  const parts = text.split(/(\r?\n)/);
  let openQuote: Quote | undefined;
  const masked = parts.map((part, index) => {
    if (index % 2 === 1) {
      return part;
    }
    const result = maskLine(part, openQuote);
    openQuote = result.openQuote;
    return result.line;
  });
  const out = masked.join("");
  return { text: out, changed: out !== text };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withholdStrings(value: unknown): unknown {
  if (typeof value === "string") {
    return WITHHELD_TEXT;
  }
  if (Array.isArray(value)) {
    return value.map(withholdStrings);
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withholdStrings(v)]));
  }
  return value;
}

/**
 * The replacement result for a Read of an env file, or undefined when the call is not
 * one or there is nothing to hide. A result whose content cannot be read is withheld whole.
 */
export function maskEnvFileRead(
  toolName: string,
  toolInput: unknown,
  toolResponse: unknown,
): { readonly output: unknown } | undefined {
  if (toolName !== "Read" || !isRecord(toolInput)) {
    return undefined;
  }
  const filePath = toolInput["file_path"];
  if (typeof filePath !== "string" || !isEnvFile(filePath)) {
    return undefined;
  }
  const file = isRecord(toolResponse) ? toolResponse["file"] : undefined;
  const content = isRecord(file) ? file["content"] : undefined;
  if (!isRecord(toolResponse) || !isRecord(file) || typeof content !== "string") {
    return { output: withholdStrings(toolResponse) };
  }
  const masked = maskEnvFileText(content);
  if (!masked.changed) {
    return undefined;
  }
  return { output: { ...toolResponse, file: { ...file, content: masked.text } } };
}
