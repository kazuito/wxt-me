export interface ScriptEntry {
  name: string;
  command: string;
  after?: string;
}

interface Property {
  key: string;
  start: number;
  valueStart: number;
  end: number;
}

interface ObjectSpan {
  open: number;
  close: number;
  props: Property[];
}

export function setScripts(raw: string, entries: ScriptEntry[]): string {
  let text = raw;
  for (const entry of entries) text = setScript(text, entry);
  return text;
}

function setScript(text: string, { name, command, after }: ScriptEntry): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const unit = detectIndentUnit(text);
  const value = JSON.stringify(command);
  const root = scanObject(text, skipWhitespace(text, 0));
  const scriptsProp = root.props.find((p) => p.key === "scripts");

  if (!scriptsProp || text[scriptsProp.valueStart] !== "{") {
    const body = `"scripts": {${eol}${unit}${unit}${JSON.stringify(name)}: ${value}${eol}${unit}}`;
    if (scriptsProp) return splice(text, scriptsProp.start, scriptsProp.end, body);
    return insertProperty(text, root, root.props.at(-1), body, unit, eol, "");
  }

  const scripts = scanObject(text, scriptsProp.valueStart);
  const existing = scripts.props.find((p) => p.key === name);
  if (existing) {
    if (JSON.parse(text.slice(existing.valueStart, existing.end)) === command) return text;
    return splice(text, existing.valueStart, existing.end, value);
  }

  const anchor = scripts.props.find((p) => p.key === after) ?? scripts.props.at(-1);
  const parentIndent = lineIndent(text, scriptsProp.start);
  return insertProperty(text, scripts, anchor, `${JSON.stringify(name)}: ${value}`, unit, eol, parentIndent);
}

function insertProperty(
  text: string,
  object: ObjectSpan,
  anchor: Property | undefined,
  body: string,
  unit: string,
  eol: string,
  parentIndent: string,
): string {
  if (!anchor) {
    const inner = `${eol}${parentIndent}${unit}${body}${eol}${parentIndent}`;
    return splice(text, object.open + 1, object.close, inner);
  }
  const first = object.props[0] as Property;
  const indent = isLineStart(text, first.start) ? lineIndent(text, first.start) : `${parentIndent}${unit}`;
  return splice(text, anchor.end, anchor.end, `,${eol}${indent}${body}`);
}

function scanObject(text: string, open: number): ObjectSpan {
  if (text[open] !== "{") throw new Error("package.json: expected an object");
  const props: Property[] = [];
  let i = skipWhitespace(text, open + 1);
  while (text[i] !== "}") {
    const start = i;
    const keyEnd = skipString(text, i);
    const key = JSON.parse(text.slice(i, keyEnd)) as string;
    i = skipWhitespace(text, keyEnd);
    if (text[i] !== ":") throw new Error("package.json: expected ':'");
    const valueStart = skipWhitespace(text, i + 1);
    const end = skipValue(text, valueStart);
    props.push({ key, start, valueStart, end });
    i = skipWhitespace(text, end);
    if (text[i] === ",") i = skipWhitespace(text, i + 1);
    else if (text[i] !== "}") throw new Error("package.json: expected ',' or '}'");
  }
  return { open, close: i, props };
}

function skipValue(text: string, i: number): number {
  const c = text[i];
  if (c === '"') return skipString(text, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    for (let j = i; j < text.length; j++) {
      const d = text[j];
      if (d === '"') j = skipString(text, j) - 1;
      else if (d === "{" || d === "[") depth++;
      else if ((d === "}" || d === "]") && --depth === 0) return j + 1;
    }
    throw new Error("package.json: unterminated value");
  }
  let j = i;
  while (j < text.length && !/[\s,}\]]/.test(text[j] as string)) j++;
  return j;
}

function skipString(text: string, i: number): number {
  if (text[i] !== '"') throw new Error("package.json: expected a string");
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === "\\") j++;
    else if (text[j] === '"') return j + 1;
  }
  throw new Error("package.json: unterminated string");
}

function skipWhitespace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i] as string)) i++;
  return i;
}

function lineIndent(text: string, pos: number): string {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, pos))?.[0] ?? "";
}

function isLineStart(text: string, pos: number): boolean {
  return lineIndent(text, pos).length === pos - (text.lastIndexOf("\n", pos - 1) + 1);
}

function detectIndentUnit(text: string): string {
  return /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
}

function splice(text: string, start: number, end: number, insert: string): string {
  return text.slice(0, start) + insert + text.slice(end);
}
