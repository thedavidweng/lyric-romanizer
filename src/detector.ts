import type { ScriptType } from './types.js';

const LETTER_RE = /\p{L}/u;

type CodeRange = readonly [start: number, end: number];

type ScriptMeta = {
  /** Unicode BMP ranges that identify the script during detection. */
  readonly ranges: readonly CodeRange[];
  /** One matching character is proof — detection short-circuits before scoring. */
  readonly definitive?: true;
  /** No built-in engine; romanization requires an external service. */
  readonly external?: true;
};

// Single source of truth for per-script knowledge on the light (engine-free)
// side of the packaging seam: detection ranges and local/external
// classification. NON_LATIN_SCRIPT_RE and requiresExternalRomanization are
// derived from this table, and the engine table in romanizer.ts is
// compile-time checked against the classification, so adding a script here is
// the single detector-side edit.
//
// Entry order is load-bearing: it is the tie-break priority of detectScript —
// on an equal character count, the earlier entry wins.
const SCRIPT_METADATA = {
  // Kana is definitive: kanji shares the Han block with chinese, so any kana
  // must decide 'japanese' before Han scoring runs.
  japanese: { ranges: [[0x3040, 0x30ff]], definitive: true },
  chinese: { ranges: [[0x4e00, 0x9fff]] },
  korean: { ranges: [[0xac00, 0xd7af]] },
  cyrillic: { ranges: [[0x0400, 0x04ff]] },
  devanagari: { ranges: [[0x0900, 0x097f]] },
  gujarati: { ranges: [[0x0a80, 0x0aff]] },
  gurmukhi: { ranges: [[0x0a00, 0x0a7f]] },
  telugu: { ranges: [[0x0c00, 0x0c7f]] },
  kannada: { ranges: [[0x0c80, 0x0cff]] },
  odia: { ranges: [[0x0b00, 0x0b7f]] },
  tamil: { ranges: [[0x0b80, 0x0bff]] },
  malayalam: { ranges: [[0x0d00, 0x0d7f]], external: true },
  bengali: { ranges: [[0x0980, 0x09ff]], external: true },
  arabic: { ranges: [[0x0600, 0x06ff]], external: true },
  hebrew: { ranges: [[0x0590, 0x05ff]], external: true },
  thai: { ranges: [[0x0e00, 0x0e7f]] },
  latin: { ranges: [] },
  other: { ranges: [], external: true },
} as const satisfies Record<ScriptType, ScriptMeta>;

/**
 * Scripts classified as external in SCRIPT_METADATA. The engine table in
 * romanizer.ts excludes exactly these members, so reclassifying a script here
 * surfaces as a compile error there.
 */
export type ExternalScript = {
  [K in ScriptType]: (typeof SCRIPT_METADATA)[K] extends { external: true } ? K : never;
}[ScriptType];

function escapeCodePoint(codePoint: number): string {
  return `\\u${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

function characterClass(ranges: readonly CodeRange[]): string {
  return ranges
    .map(([start, end]) =>
      start === end ? escapeCodePoint(start) : `${escapeCodePoint(start)}-${escapeCodePoint(end)}`,
    )
    .join('');
}

function mergeRanges(ranges: readonly CodeRange[]): CodeRange[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

const METADATA_ENTRIES = Object.entries(SCRIPT_METADATA) as Array<[ScriptType, ScriptMeta]>;

// Scored scripts in tie-break priority order: SCRIPT_METADATA entry order,
// definitive scripts excluded (they short-circuit instead of scoring).
const SCORED_SCRIPTS: Array<readonly [ScriptType, ScriptMeta]> = METADATA_ENTRIES.filter(
  ([, meta]) => meta.ranges.length > 0 && !meta.definitive,
);

// BMP lookup table derived once from SCRIPT_METADATA. Encoding: 0 = no script,
// 1..N = index+1 of the scored script in SCORED_SCRIPTS order,
// 0x80 | idx = definitive script (idx into DEFINITIVE_INDEX order).
const SCRIPT_LUT = new Uint8Array(0x10000);
const DEFINITIVE_SCRIPTS_LIST: Array<readonly [ScriptType, ScriptMeta]> = METADATA_ENTRIES.filter(
  ([, meta]) => meta.definitive,
);

let MIN_SCRIPT_CP = 0x10000;
let MAX_SCRIPT_CP = 0;
for (const [, meta] of METADATA_ENTRIES) {
  for (const [start, end] of meta.ranges) {
    if (start < MIN_SCRIPT_CP) MIN_SCRIPT_CP = start;
    if (end > MAX_SCRIPT_CP) MAX_SCRIPT_CP = end;
  }
}
for (let i = 0; i < SCORED_SCRIPTS.length; i++) {
  for (const [start, end] of SCORED_SCRIPTS[i][1].ranges) {
    for (let cp = start; cp <= end; cp++) SCRIPT_LUT[cp] = i + 1;
  }
}
for (let i = 0; i < DEFINITIVE_SCRIPTS_LIST.length; i++) {
  for (const [start, end] of DEFINITIVE_SCRIPTS_LIST[i][1].ranges) {
    for (let cp = start; cp <= end; cp++) SCRIPT_LUT[cp] = 0x80 | (i + 1);
  }
}

// Derived union of every detectable range. Also consumed by the extension
// content script's "latin fast path" during mode switching — deriving it from
// SCRIPT_METADATA keeps it aligned with detection structurally instead of by
// comment.
export const NON_LATIN_SCRIPT_RE = new RegExp(
  `[${characterClass(mergeRanges(METADATA_ENTRIES.flatMap(([, meta]) => meta.ranges)))}]`,
);

export function isLatinScript(lines: readonly string[]): boolean {
  let hasAsciiLetter = false;
  let hasNonAscii = false;
  for (const line of lines) {
    if (line === undefined) continue;
    for (let i = 0; i < line.length; i++) {
      const cp = line.charCodeAt(i);
      if (cp < 0x80) {
        if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) hasAsciiLetter = true;
        continue;
      }
      hasNonAscii = true;
      if (cp >= MIN_SCRIPT_CP && cp <= MAX_SCRIPT_CP && SCRIPT_LUT[cp] !== 0) return false;
    }
  }
  if (hasAsciiLetter) return true;
  if (!hasNonAscii) return false;
  // Accented latin letters count as letters, symbols like ♪ do not.
  return LETTER_RE.test(lines.join(''));
}

const scoreBuffer = new Uint32Array(SCORED_SCRIPTS.length);

export function detectScript(lines: readonly string[]): ScriptType {
  scoreBuffer.fill(0);
  let hasAsciiLetter = false;
  let hasNonAscii = false;

  for (const line of lines) {
    if (line === undefined) continue;
    for (let i = 0; i < line.length; i++) {
      const cp = line.charCodeAt(i);
      if (cp < 0x80) {
        if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) hasAsciiLetter = true;
        continue;
      }
      hasNonAscii = true;
      if (cp < MIN_SCRIPT_CP || cp > MAX_SCRIPT_CP) continue;
      const cell = SCRIPT_LUT[cp];
      if (cell === 0) continue;
      if (cell & 0x80) return DEFINITIVE_SCRIPTS_LIST[(cell & 0x7f) - 1][0];
      scoreBuffer[cell - 1]++;
    }
  }

  let bestIndex = -1;
  let bestScore = 0;
  for (let i = 0; i < SCORED_SCRIPTS.length; i++) {
    if (scoreBuffer[i] > bestScore) {
      bestScore = scoreBuffer[i];
      bestIndex = i;
    }
  }
  if (bestIndex >= 0) return SCORED_SCRIPTS[bestIndex][0];

  if (hasAsciiLetter) return 'latin';
  // Joined test so a letter whose surrogate pair is split across lines is
  // still recognized; this fallback only runs for non-ASCII input.
  if (hasNonAscii && LETTER_RE.test(lines.join(''))) return 'latin';
  return 'other';
}

export function requiresExternalRomanization(script: ScriptType): boolean {
  // Own-property check so an out-of-contract string from untyped callers
  // (including inherited names like 'toString') returns false rather than
  // resolving up the prototype chain.
  if (!Object.hasOwn(SCRIPT_METADATA, script)) return false;
  return (SCRIPT_METADATA as Record<string, ScriptMeta>)[script].external === true;
}
