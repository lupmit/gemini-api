const LENGTH_MARKER_PATTERN = /(\d+)\n/y;
const VOLATILE_SYMBOLS = new Set<string>([..." \n\t\r!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"]);
const FLICKER_ESC_RE = /\\+[`*_~].*$/;

export function getNestedValue(data: unknown, path: Array<number | string>, defaultValue?: unknown): unknown {
  let current: unknown = data;
  for (const key of path) {
    if (typeof key === "number") {
      if (!Array.isArray(current)) {
        return defaultValue;
      }
      const index = key < 0 ? current.length + key : key;
      if (index < 0 || index >= current.length) {
        return defaultValue;
      }
      current = current[index];
      continue;
    }

    if (typeof current !== "object" || current === null || !(key in current)) {
      return defaultValue;
    }
    current = (current as Record<string, unknown>)[key];
  }

  return current ?? defaultValue;
}

function getCleanText(text: string): string {
  if (!text) {
    return "";
  }
  const clipped = text.endsWith("\n```") ? text.slice(0, -4) : text;
  return clipped.replace(FLICKER_ESC_RE, "");
}

function getFingerprintLength(text: string): number {
  let count = 0;
  for (const char of text) {
    if (!VOLATILE_SYMBOLS.has(char)) {
      count += 1;
    }
  }
  return count;
}

export function getDeltaByFpLen(newRaw: string, lastSentClean: string, isFinal: boolean): [string, string] {
  const nextClean = isFinal ? newRaw : getCleanText(newRaw);

  if (nextClean.startsWith(lastSentClean)) {
    return [nextClean.slice(lastSentClean.length), nextClean];
  }

  const targetFingerprint = getFingerprintLength(lastSentClean);
  if (targetFingerprint === 0) {
    return [nextClean, nextClean];
  }

  let seen = 0;
  let splitIndex = 0;
  for (let i = 0; i < nextClean.length; i += 1) {
    if (!VOLATILE_SYMBOLS.has(nextClean[i])) {
      seen += 1;
      if (seen === targetFingerprint) {
        splitIndex = i + 1;
        break;
      }
    }
  }

  if (splitIndex === 0) {
    let common = 0;
    while (common < nextClean.length && common < lastSentClean.length && nextClean[common] === lastSentClean[common]) {
      common += 1;
    }
    return [nextClean.slice(common), nextClean];
  }

  return [nextClean.slice(splitIndex), nextClean];
}

export function parseResponseByFrame(content: string): { parts: unknown[]; rest: string } {
  const parts: unknown[] = [];
  let consumed = 0;

  while (consumed < content.length) {
    while (consumed < content.length && /\s/.test(content[consumed])) {
      consumed += 1;
    }

    LENGTH_MARKER_PATTERN.lastIndex = consumed;
    const match = LENGTH_MARKER_PATTERN.exec(content);
    if (!match) {
      break;
    }

    const markerStart = match.index;
    const digitsLength = match[1].length;
    const length = Number.parseInt(match[1], 10);

    // Gemini's length marker is measured from immediately after the digits,
    // so the counted segment starts at the newline following the number.
    const start = markerStart + digitsLength;
    const end = start + length;

    if (end > content.length) {
      break;
    }

    const chunk = content.slice(start, end).trim();
    consumed = end;

    if (!chunk) {
      continue;
    }

    try {
      const parsed = JSON.parse(chunk);
      if (Array.isArray(parsed)) {
        parts.push(...parsed);
      } else {
        parts.push(parsed);
      }
    } catch {
      continue;
    }
  }

  return { parts, rest: content.slice(consumed) };
}

export function extractJsonFromResponse(text: string): unknown[] {
  let content = text;
  if (content.startsWith(")]}'")) {
    content = content.slice(4);
  }
  content = content.trimStart();

  const framed = parseResponseByFrame(content);
  if (framed.parts.length) {
    return framed.parts;
  }

  try {
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // fallthrough
  }

  const lines = content
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const collection: unknown[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (Array.isArray(parsed)) {
        collection.push(...parsed);
      } else {
        collection.push(parsed);
      }
    } catch {
      continue;
    }
  }

  if (!collection.length) {
    throw new Error("Could not find a valid JSON object or array in the response.");
  }

  return collection;
}
