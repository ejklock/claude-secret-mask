import { isRecord, mapStrings } from "./strings.js";

export const MASK_TEXT = "[MASKED by secret-mask: original value hidden for security]";
export const WITHHELD_TEXT =
  "[WITHHELD by secret-mask: this output could not be checked, so it was hidden for security]";

                                                                              

                       

const PAIR = /^(\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*)(.*)$/;
const COMMENT_AFTER_VALUE = /^\s+#/;

/** An env file is named by its basename alone; the target of a symlink is never consulted. */
export function isEnvFile(filePath        )          {
  const basename = filePath.slice(filePath.lastIndexOf("/") + 1);
  return basename === ".env" || basename.startsWith(".env.");
}

function closingQuoteIndex(text        , quote       , from        )         {
  for (let i = from; i < text.length; i++) {
    if (quote === '"' && text[i] === "\\") {
      i++;
    } else if (text[i] === quote) {
      return i;
    }
  }
  return -1;
}

                                                                                   

function maskQuotedValue(prefix        , rest        , quote       )             {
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

function maskUnquotedValue(prefix        , rest        )             {
  const commentAt = rest.search(/\s#/);
  const tail = commentAt === -1 ? "" : rest.slice(commentAt);
  return { line: prefix + MASK_TEXT + tail, openQuote: undefined };
}

function maskPair(prefix        , rest        )             {
  const first = rest[0];
  if (rest === "" || (first === "#" && /\s$/.test(prefix))) {
    return { line: prefix + rest, openQuote: undefined };
  }
  if (first === '"' || first === "'") {
    return maskQuotedValue(prefix, rest, first);
  }
  return maskUnquotedValue(prefix, rest);
}

function maskLine(line        , openQuote                   )             {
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
  if (pair === null || /^=+$/.test(pair[3] ?? "")) {
    return { line: MASK_TEXT, openQuote: undefined };
  }
  return maskPair(pair[1] ?? "", pair[3] ?? "");
}

/** Hides every value and keeps every key, comment, blank line and line ending. */
export function maskEnvFileText(text        )             {
  const parts = text.split(/(\r?\n)/);
  let openQuote                   ;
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

                                                                         

                                                                                             

function unquotedValue(rest        )         {
  const commentAt = rest.search(/\s#/);
  return (commentAt === -1 ? rest : rest.slice(0, commentAt)).trim();
}

                                                                                

function continueEntry(pending              , line        )            {
  const end = closingQuoteIndex(line, pending.quote, 0);
  const value = `${pending.value}\n${end === -1 ? line : line.slice(0, end)}`;
  return end === -1 ? { pending: { ...pending, value } } : { entry: { name: pending.name, value } };
}

function startEntry(line        )            {
  const trimmed = line.trim();
  const pair = trimmed === "" || trimmed.startsWith("#") ? null : PAIR.exec(line);
  const name = pair?.[2];
  const rest = pair?.[3] ?? "";
  if (name === undefined || /^=+$/.test(rest)) {
    return {};
  }
  const first = rest[0];
  if (first !== '"' && first !== "'") {
    return { entry: { name, value: unquotedValue(rest) } };
  }
  const end = closingQuoteIndex(rest, first, 1);
  return end === -1
    ? { pending: { name, quote: first, value: rest.slice(1) } }
    : { entry: { name, value: rest.slice(1, end) } };
}

/**
 * The name and value of every assignment in env text, read with the line grammar of
 * maskEnvFileText: comments and blank lines skipped, a quoted value without its quotes, and a
 * quoted value that spans lines joined with "\n". An unterminated quote runs to the end.
 */
export function parseEnvEntries(text        )                      {
  const entries             = [];
  let pending                          ;
  for (const line of text.split(/\r?\n/)) {
    const step = pending === undefined ? startEntry(line) : continueEntry(pending, line);
    if (step.entry !== undefined) {
      entries.push(step.entry);
    }
    pending = step.pending;
  }
  if (pending !== undefined) {
    entries.push({ name: pending.name, value: pending.value });
  }
  return entries;
}

const NUMBERED_ROW = /^\d+[:-]/;
const ROW_LOCATION = /[:-]\d+[:-]/g;
// No real path is longer; the bound keeps a hostile row from costing a scan per separator.
const MAX_PATH_LENGTH = 4096;

function maskRowLine(line        )         {
  return maskEnvFileText(line).text;
}

                                                                        

/** Where the line part starts in a "path:N:line" or "path-N-line" row whose path `accept`s. */
function locateRowLine(row        , accept                           )                         {
  const location = new RegExp(ROW_LOCATION);
  for (let hit = location.exec(row); hit !== null; hit = location.exec(row)) {
    if (hit.index > MAX_PATH_LENGTH) {
      return undefined;
    }
    const file = row.slice(0, hit.index);
    if (accept(file)) {
      return { file, lineStart: hit.index + hit[0].length };
    }
    location.lastIndex = hit.index + 1;
  }
  return undefined;
}

function envFileRowLineStart(row        )                     {
  return locateRowLine(row, isEnvFile)?.lineStart;
}

                 
                                    
                          
                        
  

function hasExtension(file        )          {
  return file.slice(file.lastIndexOf("/") + 1).includes(".");
}

/**
 * The file and line part of a Grep content row. Rows of a search in one file are "N:line"; a
 * searched path without an extension may be a directory, so its rows are read as "path:N:line"
 * first. A row with no location keeps `file` undefined and is all line part.
 */
function splitGrepRow(row        , searched                    )           {
  const numbered = NUMBERED_ROW.exec(row)?.[0];
  const single =
    searched !== undefined && numbered !== undefined
      ? { file: searched, lineStart: numbered.length }
      : undefined;
  const located =
    single !== undefined && hasExtension(single.file)
      ? single
      : (locateRowLine(row, () => true) ?? single);
  const lineStart = located?.lineStart ?? 0;
  return { file: located?.file, prefix: row.slice(0, lineStart), line: row.slice(lineStart) };
}

/**
 * Maps the line part of every row of a Grep content string with the file the row came from,
 * keeping each row's prefix, the "--" separators and the line endings. `searched` is the
 * path the search was given.
 */
export function mapGrepRows(
  content        ,
  searched                    ,
  map                                                    ,
)         {
  return content
    .split(/(\r?\n)/)
    .map((part, index) => {
      if (index % 2 === 1 || part === "--") {
        return part;
      }
      const row = splitGrepRow(part, searched);
      return row.prefix + map(row.line, row.file);
    })
    .join("");
}

function maskGrepRow(row        , searchedIsEnvFile         )         {
  if (searchedIsEnvFile) {
    if (row === "--") {
      return row;
    }
    const prefix = NUMBERED_ROW.exec(row)?.[0] ?? "";
    return prefix + maskRowLine(row.slice(prefix.length));
  }
  const lineStart = envFileRowLineStart(row);
  return lineStart === undefined ? row : row.slice(0, lineStart) + maskRowLine(row.slice(lineStart));
}

/**
 * The replacement result for a Grep in content mode, or undefined when no row of an env file
 * holds anything to hide. Rows of an env file are masked like a Read of it; other rows stay.
 */
export function maskEnvFileGrep(
  toolName        ,
  toolInput         ,
  toolResponse         ,
)          {
  if (toolName !== "Grep" || !isRecord(toolResponse) || toolResponse["mode"] !== "content") {
    return undefined;
  }
  const content = toolResponse["content"];
  if (typeof content !== "string") {
    return undefined;
  }
  const searched = isRecord(toolInput) ? toolInput["path"] : undefined;
  const searchedIsEnvFile = typeof searched === "string" && isEnvFile(searched);
  const masked = content
    .split(/(\r?\n)/)
    .map((part, index) => (index % 2 === 1 ? part : maskGrepRow(part, searchedIsEnvFile)))
    .join("");
  return masked === content ? undefined : { ...toolResponse, content: masked };
}

function isEnvFileRead(toolName        , toolInput         )          {
  const filePath = isRecord(toolInput) ? toolInput["file_path"] : undefined;
  return toolName === "Read" && typeof filePath === "string" && isEnvFile(filePath);
}

                                                                                         

/**
 * The replacement result for a Read of an env file, or undefined when the call is not
 * one or there is nothing to hide. A result whose content cannot be read is withheld whole.
 */
export function maskEnvFileRead(
  toolName        ,
  toolInput         ,
  toolResponse         ,
)                                {
  if (!isEnvFileRead(toolName, toolInput)) {
    return undefined;
  }
  const file = isRecord(toolResponse) ? toolResponse["file"] : undefined;
  const content = isRecord(file) ? file["content"] : undefined;
  if (!isRecord(toolResponse) || !isRecord(file) || typeof content !== "string") {
    return { output: mapStrings(toolResponse, () => WITHHELD_TEXT).value, withheld: true };
  }
  const masked = maskEnvFileText(content);
  if (!masked.changed) {
    return undefined;
  }
  return { output: { ...toolResponse, file: { ...file, content: masked.text } }, withheld: false };
}
