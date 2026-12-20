import { NON_LATIN_SCRIPT_RE, detectScript } from './detector.js';
import {
  createDefaultEngines,
  resolveEngineLine,
  type BatchCache,
  type BuiltInEngineEntry,
  type EngineScript,
  type LineResolution,
} from './engines.js';
import type {
  RomanizeEngine,
  RomanizeEngineContext,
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
const MEMO_ENTRY_LIMIT = 512;
const MEMO_SOURCE_CHAR_LIMIT = 256 * 1024;

const isTrivialLine = (line: string): boolean => !line.trim() || !HAS_LETTER_RE.test(line);
const isLatinNoop = (line: string): boolean =>
  ASCII_LETTER_RE.test(line) && !NON_LATIN_SCRIPT_RE.test(line);

type Dialect = RomanizeEngineContext['dialect'];
type MemoNode = {
  key: string;
  text: string;
  prev: MemoNode;
  next: MemoNode;
};
type MemoLeaf = {
  entries: Map<string, MemoNode>;
  sourceChars: number;
  head: MemoNode;
  freeNodes: MemoNode[];
};

class DefaultRomanizer implements Romanizer {
  private readonly engines: Partial<Record<ScriptType, RomanizeEngine>>;
  private readonly defaultEngines: Record<EngineScript, BuiltInEngineEntry>;
  private readonly memo = new Map<EngineScript, Map<Dialect, MemoLeaf>>();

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

    const dialect = options?.dialect ?? 'mandarin';
    const entry = this.defaultEngines[script as EngineScript];
    const isBuiltIn = entry !== undefined && engine === entry.romanize;
    const isMemoizable = isBuiltIn && (script !== 'chinese' || dialect === 'mandarin');
    const leaf = isMemoizable
      ? this.getMemoLeaf(script as EngineScript, dialect, false)
      : undefined;
    const outLines = Array<string>(lines.length);
    const fallbacks = Array<boolean>(lines.length);
    const missLines: string[] = [];
    const missIndexes: number[] = [];

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const memoized = leaf ? this.memoGet(leaf, line) : undefined;
      if (memoized !== undefined) {
        outLines[index] = memoized;
        fallbacks[index] = false;
        continue;
      }
      if (isTrivialLine(line) || isLatinNoop(line)) {
        outLines[index] = line;
        fallbacks[index] = false;
        continue;
      }

      missLines.push(line);
      missIndexes.push(index);
    }

    if (missLines.length === 0) return { script, lines: outLines, fallbacks };
    if (isBuiltIn) await entry.warmup().catch(() => undefined);

    const context = { dialect } as const;
    const cache: BatchCache = { results: new Map(), inFlight: new Map(), hasAsync: false };
    const pending: Promise<void>[] = [];
    const storeResolution = (slot: number, resolution: LineResolution): void => {
      const index = missIndexes[slot];
      outLines[index] = resolution.text;
      fallbacks[index] = resolution.fallback;
      if (isMemoizable && !resolution.fallback) {
        this.memoSet(script as EngineScript, dialect, missLines[slot], resolution.text);
      }
    };

    for (let slot = 0; slot < missLines.length; slot += 1) {
      const resolution = resolveEngineLine(
        missLines[slot],
        engine as RomanizeEngine,
        context,
        isBuiltIn ? cache : undefined,
      );
      if (resolution instanceof Promise) {
        pending.push(
          resolution.then((resolvedLine) => {
            storeResolution(slot, resolvedLine);
          }),
        );
      } else {
        storeResolution(slot, resolution);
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

  private getMemoLeaf(
    script: EngineScript,
    dialect: Dialect,
    create: boolean,
  ): MemoLeaf | undefined {
    let dialects = this.memo.get(script);
    if (!dialects) {
      if (!create) return undefined;
      dialects = new Map();
      this.memo.set(script, dialects);
    }
    let leaf = dialects.get(dialect);
    if (!leaf && create) {
      const head = { key: '', text: '' } as MemoNode;
      head.prev = head;
      head.next = head;
      leaf = { entries: new Map(), sourceChars: 0, head, freeNodes: [] };
      dialects.set(dialect, leaf);
    }
    return leaf;
  }

  private memoGet(leaf: MemoLeaf, line: string): string | undefined {
    const node = leaf.entries.get(line);
    if (node === undefined) return undefined;
    if (leaf.head.prev !== node) {
      node.prev.next = node.next;
      node.next.prev = node.prev;
      node.prev = leaf.head.prev;
      node.next = leaf.head;
      leaf.head.prev.next = node;
      leaf.head.prev = node;
    }
    return node.text;
  }

  private memoSet(script: EngineScript, dialect: Dialect, line: string, text: string): void {
    if (line.length > MEMO_SOURCE_CHAR_LIMIT) return;
    const leaf = this.getMemoLeaf(script, dialect, true);
    if (!leaf) return;
    let node = leaf.entries.get(line);
    if (node) {
      node.text = text;
      node.prev.next = node.next;
      node.next.prev = node.prev;
    } else {
      node = leaf.freeNodes.pop() ?? ({ key: '', text: '' } as MemoNode);
      node.key = line;
      node.text = text;
      leaf.entries.set(line, node);
      leaf.sourceChars += line.length;
    }
    node.prev = leaf.head.prev;
    node.next = leaf.head;
    leaf.head.prev.next = node;
    leaf.head.prev = node;
    while (leaf.entries.size > MEMO_ENTRY_LIMIT || leaf.sourceChars > MEMO_SOURCE_CHAR_LIMIT) {
      const oldest = leaf.head.next;
      if (oldest === leaf.head) break;
      oldest.next.prev = leaf.head;
      leaf.head.next = oldest.next;
      leaf.entries.delete(oldest.key);
      leaf.sourceChars -= oldest.key.length;
      oldest.key = '';
      oldest.text = '';
      oldest.prev = oldest;
      oldest.next = oldest;
      leaf.freeNodes.push(oldest);
    }
  }
}

export function createRomanizer(options?: RomanizerOptions): Romanizer {
  return new DefaultRomanizer(options);
}
