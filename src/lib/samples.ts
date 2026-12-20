/**
 * Sample mode: the 13 supplied payloads, sent as their exact original text.
 *
 * `JSON.stringify(JSON.parse(text))` is not byte-faithful: `-0.250` becomes `-0.25`,
 * key order and whitespace may change, and a number with more digits than a double
 * holds would be altered. The API keeps exact decimal text (ADR-014), so the sender
 * slices each `payload` value straight out of the fixture file instead.
 */

export interface Sample {
  /** 1-based, matching the numbering in the workspace TEST_MATRIX. */
  index: number;
  name: string;
  description: string;
  /** The payload exactly as written in the fixture file. */
  text: string;
}

/** Index just past the JSON string that starts at `start` (which must be a quote). */
function skipString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") i += 2;
    else if (ch === '"') return i + 1;
    else i += 1;
  }
  throw new Error("unterminated string in fixture");
}

/** Index just past the JSON object or array that starts at `start`. */
function skipContainer(text: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      i = skipString(text, i);
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  throw new Error("unterminated object in fixture");
}

/**
 * The raw text of every `"payload": {...}` value, in file order. Keys are matched only
 * outside string literals, so a string containing `"payload"` can't confuse it.
 */
export function extractPayloadTexts(fileText: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < fileText.length) {
    const ch = fileText[i];
    if (ch !== '"') {
      i += 1;
      continue;
    }
    const end = skipString(fileText, i);
    const key = fileText.slice(i, end);
    i = end;
    if (key !== '"payload"') continue;
    let j = i;
    while (/\s/.test(fileText[j] ?? "")) j += 1;
    if (fileText[j] !== ":") continue; // a string value "payload", not a key
    j += 1;
    while (/\s/.test(fileText[j] ?? "")) j += 1;
    if (fileText[j] !== "{") throw new Error("payload is not an object");
    const close = skipContainer(fileText, j);
    out.push(fileText.slice(j, close));
    i = close;
  }
  return out;
}

interface SampleFile {
  payloads: Array<{ name: string; description: string; payload: unknown }>;
}

/** Parse the fixture file into samples, checking the raw slices against the parsed file. */
export function parseSamples(fileText: string): Sample[] {
  const parsed = JSON.parse(fileText) as SampleFile;
  const texts = extractPayloadTexts(fileText);
  if (texts.length !== parsed.payloads.length) {
    throw new Error(`found ${texts.length} payload texts but ${parsed.payloads.length} payloads`);
  }
  return parsed.payloads.map((entry, i) => {
    const text = texts[i]!;
    if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(entry.payload)) {
      throw new Error(`payload text ${i + 1} does not match the parsed payload`);
    }
    return { index: i + 1, name: entry.name, description: entry.description, text };
  });
}
