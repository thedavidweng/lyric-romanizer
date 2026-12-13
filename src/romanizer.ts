import { NON_LATIN_SCRIPT_RE, detectScript } from './detector.js';
import {
  createDefaultEngines,
  fallbackRomanization,
  peekBatchCache,
  resolveEngineLine,
  type BatchCache,
  type BuiltInEngineEntry,
  type EngineScript,
} from './engines.js';
import type {
  RomanizeEngine,
  RomanizeOptions,
  RomanizeResult,
  Romanizer,
  RomanizerOptions,
  ScriptType,
} from './types.js';
import { UnsupportedRomanizationError } from './types.js';

export { selectCyrillicPreset } from './engines.js';

const DEFAULT_JAPANESE_DICT_PATH = 'https://cdn.jsdelivr.net/npm/kuromoji/dict';
const HAS_LETTER_RE = /\p{L}/u;
const ASCII_LETTER_RE = /[A-Za-z]/;

const isTrivialLine = (line: string): boolean => !line.trim() || !HAS_LETTER_RE.test(line);
const isLatinNoop = (line: string): boolean =>
  ASCII_LETTER_RE.test(line) && !NON_LATIN_SCRIPT_RE.test(line);

class DefaultRomanizer implements Romanizer {
  private readonly engines: Partial<Record<ScriptType, RomanizeEngine>>;
  private readonly defaultEngines: Record<EngineScript, BuiltInEngineEntry>;

  constructor(options?: RomanizerOptions) {
    this.defaultEngines = createDefaultEngines(
      options?.japaneseDictPath ?? DEFAULT_JAPANESE_DICT_PATH,
    );
    const engines = Object.create(null) as Partial<Record<ScriptType, RomanizeEngine>>;
    for (const [script, entry] of Object.entries(this.defaultEngines)) {
      engines[script as ScriptType] = entry.romanize;
    }
    for (const [script, engine] of Object.entries(options?.engines ?? {})) {
      if (engine) engines[script as ScriptType] = engine;
    }
    this.engines = engines;
  }

  async warmup(scripts?: ScriptType | readonly ScriptType[]): Promise<void> {
    const requested =
      scripts === undefined
        ? (Object.keys(this.defaultEngines) as EngineScript[])
        : [scripts].flat();
    await Promise.all(requested.map((script) => this.preload(script)));
  }

  async romanizeLine(line: string, options?: RomanizeOptions): Promise<string> {
    if (isTrivialLine(line)) return line;
    const script = options?.script ?? detectScript([line]);
    if (script === 'latin') return line;
    const engine = this.engines[script];
    if (!engine) throw new UnsupportedRomanizationError(script);
    if (isLatinNoop(line)) return line;
    const resolution = await resolveEngineLine(line, engine, {
      dialect: options?.dialect ?? 'mandarin',
    });
    return resolution.text;
  }

  async romanizeLines(
    lines: readonly string[],
    options?: RomanizeOptions,
  ): Promise<RomanizeResult> {
    const script = options?.script ?? detectScript(lines);
    const engine = this.engines[script];
    if (script !== 'latin' && !engine) throw new UnsupportedRomanizationError(script);
    if (script === 'latin') return { script, lines: [...lines], fallbacks: lines.map(() => false) };

    const entry = this.defaultEngines[script as EngineScript];
    const isBuiltIn = entry !== undefined && engine === entry.romanize;
    let warmupFailed = false;
    if (isBuiltIn) await entry.warmup().catch(() => (warmupFailed = true));

    const context = { dialect: options?.dialect ?? 'mandarin' } as const;
    const outLines = Array.from({ length: lines.length }) as string[];
    const fallbacks = Array.from({ length: lines.length }) as boolean[];
    const cache: BatchCache = { results: new Map(), inFlight: new Map(), hasAsync: false };
    const pending: Promise<void>[] = [];

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const cached = isBuiltIn ? peekBatchCache(cache, line) : undefined;
      const resolution =
        cached ??
        (isTrivialLine(line) || isLatinNoop(line)
          ? { text: line, fallback: false }
          : warmupFailed
            ? fallbackRomanization(line)
            : resolveEngineLine(
                line,
                engine as RomanizeEngine,
                context,
                isBuiltIn ? cache : undefined,
              ));
      if (resolution instanceof Promise) {
        pending.push(
          resolution.then((resolvedLine) => {
            outLines[index] = resolvedLine.text;
            fallbacks[index] = resolvedLine.fallback;
          }),
        );
      } else {
        outLines[index] = resolution.text;
        fallbacks[index] = resolution.fallback;
      }
    }
    if (pending.length > 0) await Promise.all(pending);
    return { script, lines: outLines, fallbacks };
  }

  private async preload(script: ScriptType): Promise<void> {
    const entry = this.defaultEngines[script as EngineScript];
    if (!entry || this.engines[script] !== entry.romanize) return;
    await entry.warmup();
  }
}

export function createRomanizer(options?: RomanizerOptions): Romanizer {
  return new DefaultRomanizer(options);
}
