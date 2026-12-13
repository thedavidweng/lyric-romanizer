import type Kuroshiro from '@sglkc/kuroshiro';
import type { ExternalScript } from './detector.js';
import type { RomanizeEngine, RomanizeEngineContext, ScriptType } from './types.js';

export type EngineScript = Exclude<ScriptType, ExternalScript | 'latin'>;

export type LazyLoader<T> = (() => Promise<T>) & { peek: () => T | undefined };

export function lazy<T>(load: () => Promise<T>): LazyLoader<T> {
  let cached: Promise<T> | null = null;
  let value: T | undefined;
  const loader = (() => {
    if (!cached) {
      cached = load().then(
        (loaded) => {
          value = loaded;
          return loaded;
        },
        (error) => {
          cached = null;
          value = undefined;
          throw error;
        },
      );
    }
    return cached;
  }) as LazyLoader<T>;
  loader.peek = () => value;
  return loader;
}

function resolved<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Failed to resolve ${what} from its module.`);
  return value;
}

function loadInterop<T>(
  load: () => Promise<unknown>,
  key: string,
  what: string,
  preferDefaultValue = false,
): LazyLoader<T> {
  return lazy(async () => {
    const mod = (await load()) as Record<string, unknown> & { default?: unknown };
    const fallback =
      mod.default !== null && typeof mod.default === 'object'
        ? (mod.default as Record<string, unknown>)[key]
        : undefined;
    const value = preferDefaultValue
      ? (mod.default ?? mod[key] ?? fallback)
      : (mod[key] ?? fallback);
    return resolved(value as T | undefined, what);
  });
}

type Pinyin = (line: string, options: { toneType: 'symbol'; type: 'string' }) => string;
type LineEngine = (line: string) => string;
type JyutpingModule = typeof import('to-jyutping');
type SanscriptEngine = { t: (line: string, from: string, to: string) => string };
type CyrillicFactory = (config: { preset: 'ru' | 'uk' }) => { transform: (line: string) => string };

const loadPinyin = loadInterop<Pinyin>(() => import('pinyin-pro'), 'pinyin', 'pinyin');
const loadJyutping = lazy(() => import('to-jyutping'));
const loadKorean = loadInterop<LineEngine>(
  () => import('@romanize/korean'),
  'romanize',
  'korean romanize',
);
const loadThai = loadInterop<LineEngine>(
  () => import('@dehoist/romanize-thai'),
  'romanize',
  'thai romanize',
  true,
);
const loadTamil = loadInterop<LineEngine>(
  () => import('tamil-romanizer'),
  'romanize',
  'tamil romanize',
);
const loadSanscript = loadInterop<SanscriptEngine>(
  () => import('@indic-transliteration/sanscript'),
  'Sanscript',
  'Sanscript',
  true,
);

export const loadTransliterate = loadInterop<LineEngine>(
  () => import('transliteration'),
  'transliterate',
  'transliterate',
);

const loadCyrillicTranslit = lazy(async () => {
  const mod = await import('cyrillic-to-translit-js');
  const factory = resolved(
    (mod.default ?? (mod as unknown as { default?: CyrillicFactory })) as
      | CyrillicFactory
      | undefined,
    'CyrillicToTranslit',
  );
  return { ru: factory({ preset: 'ru' }), uk: factory({ preset: 'uk' }) };
});

export function selectCyrillicPreset(line: string): 'ru' | 'uk' {
  return /[іїєґ]/i.test(line) ? 'uk' : 'ru';
}

export type LineResolution = { text: string; fallback: boolean };
export type BatchCache = {
  results: Map<string, string>;
  inFlight: Map<string, Promise<LineResolution>>;
  hasAsync: boolean;
};

export async function fallbackRomanization(line: string): Promise<LineResolution> {
  try {
    return { text: (await loadTransliterate())(line), fallback: true };
  } catch {
    return { text: line, fallback: true };
  }
}

export function peekBatchCache(
  cache: BatchCache,
  line: string,
): LineResolution | Promise<LineResolution> | undefined {
  const cached = cache.results.get(line);
  if (cached !== undefined) return { text: cached, fallback: false };
  return cache.hasAsync ? cache.inFlight.get(line) : undefined;
}

export function resolveEngineLine(
  line: string,
  engine: RomanizeEngine,
  context: RomanizeEngineContext,
  cache?: BatchCache,
): LineResolution | Promise<LineResolution> {
  const pending = cache ? peekBatchCache(cache, line) : undefined;
  if (pending) return pending;

  let result: string | Promise<string>;
  try {
    result = engine(line, context);
  } catch {
    return fallbackRomanization(line);
  }
  if (typeof result === 'string') {
    cache?.results.set(line, result);
    return { text: result, fallback: false };
  }

  if (cache) cache.hasAsync = true;
  const shared = result.then(
    (text) => {
      cache?.results.set(line, text);
      cache?.inFlight.delete(line);
      return { text, fallback: false };
    },
    () => {
      cache?.inFlight.delete(line);
      return fallbackRomanization(line);
    },
  );
  cache?.inFlight.set(line, shared);
  return shared;
}

export type BuiltInEngineEntry = {
  romanize: RomanizeEngine;
  warmup: () => Promise<unknown>;
};

function syncEngine<T>(
  loader: LazyLoader<T>,
  convert: (engine: T, line: string) => string,
): RomanizeEngine {
  return (line) => {
    const loaded = loader.peek();
    if (loaded !== undefined) return convert(loaded, line);
    return loader().then((engine) => convert(engine, line));
  };
}

export function createDefaultEngines(
  japaneseDictPath: string,
): Record<EngineScript, BuiltInEngineEntry> {
  const loadKuroshiro = lazy(async (): Promise<Kuroshiro> => {
    const [kuroshiroModule, analyzerModule] = await Promise.all([
      import('@sglkc/kuroshiro'),
      import('@sglkc/kuroshiro-analyzer-kuromoji'),
    ]);
    const KuroshiroCtor =
      kuroshiroModule.default ?? (kuroshiroModule as unknown as typeof kuroshiroModule.default);
    const KuromojiAnalyzer =
      analyzerModule.default ?? (analyzerModule as unknown as typeof analyzerModule.default);
    const instance = new KuroshiroCtor();
    await instance.init(new KuromojiAnalyzer({ dictPath: japaneseDictPath }));
    return instance;
  });

  const pinyinFastPath = (line: string): string | Promise<string> => {
    const loaded = loadPinyin.peek();
    if (loaded !== undefined) return loaded(line, { toneType: 'symbol', type: 'string' });
    return loadPinyin().then((pinyin) => pinyin(line, { toneType: 'symbol', type: 'string' }));
  };

  const tryJyutping = (jyutping: JyutpingModule, line: string): string | undefined => {
    try {
      return jyutping.getJyutpingText(line) || undefined;
    } catch {
      return undefined;
    }
  };

  const sanscriptEngine = (scheme: string): RomanizeEngine =>
    syncEngine(loadSanscript, (sanscript, line) => sanscript.t(line, scheme, 'iast'));

  return {
    japanese: {
      romanize: async (line) => {
        const kuroshiro = await loadKuroshiro();
        return kuroshiro.convert(line, { to: 'romaji', mode: 'spaced' });
      },
      warmup: loadKuroshiro,
    },
    chinese: {
      romanize: (line, context) => {
        if (context.dialect !== 'cantonese') return pinyinFastPath(line);
        const loadedJyutping = loadJyutping.peek();
        if (loadedJyutping !== undefined) {
          const result = tryJyutping(loadedJyutping, line);
          if (result) return result;
          return pinyinFastPath(line);
        }
        return (async () => {
          const jyutping = await loadJyutping().catch(() => undefined);
          const result = jyutping ? tryJyutping(jyutping, line) : undefined;
          return result ?? pinyinFastPath(line);
        })();
      },
      warmup: () => Promise.all([loadPinyin(), loadJyutping()]),
    },
    korean: {
      romanize: syncEngine(loadKorean, (romanize, line) => romanize(line)),
      warmup: loadKorean,
    },
    cyrillic: {
      romanize: syncEngine(loadCyrillicTranslit, (translit, line) =>
        translit[selectCyrillicPreset(line)].transform(line),
      ),
      warmup: loadCyrillicTranslit,
    },
    devanagari: { romanize: sanscriptEngine('devanagari'), warmup: loadSanscript },
    gujarati: { romanize: sanscriptEngine('gujarati'), warmup: loadSanscript },
    gurmukhi: { romanize: sanscriptEngine('gurmukhi'), warmup: loadSanscript },
    telugu: { romanize: sanscriptEngine('telugu'), warmup: loadSanscript },
    kannada: { romanize: sanscriptEngine('kannada'), warmup: loadSanscript },
    odia: { romanize: sanscriptEngine('oriya'), warmup: loadSanscript },
    tamil: {
      romanize: syncEngine(loadTamil, (romanize, line) => romanize(line)),
      warmup: loadTamil,
    },
    thai: {
      romanize: syncEngine(loadThai, (romanize, line) => romanize(line)),
      warmup: loadThai,
    },
  };
}
