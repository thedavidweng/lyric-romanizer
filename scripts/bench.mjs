// Canonical whole-library benchmark for the published build.
// Run after `bun run build`: node scripts/bench.mjs
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const distIndex = new URL('../dist/index.js', import.meta.url);
const distDict = new URL('../dist/dict.js', import.meta.url);
if (!existsSync(distIndex) || !existsSync(distDict)) {
  console.error('bench FAILED: dist is missing; run `bun run build` first');
  process.exit(1);
}

const { createRomanizer, detectScript, isLatinScript } = await import('../dist/index.js');
const dictModule = await import('../dist/dict.js');
const { KUROMOJI_DICT_FILES, resolveKuromojiDictDir } = dictModule;

const ROUNDS = 9;
const DETECTION_ITERATIONS = 100_000;
const CHORUS_ITERATIONS = 100;
const ENGINE_ITERATIONS = 500;
const FALLBACK_ITERATIONS = 100;
const DICT_CACHED_ITERATIONS = 5_000_000;
const DICT_VERIFY_ITERATIONS = 1_000;
const CHORUS_REPETITIONS = 4;

const VERSE_LINES = [
  '月色照亮安静的海面',
  '晚风吹过无人的长街',
  '我们把回忆折成纸船',
  '让它漂向遥远的天边',
  '灯火落在城市的肩膀',
  '影子跟随脚步慢慢延长',
  '旧歌穿过拥挤的人群',
  '像星光落在孤独的心上',
  '清晨带来未写完的信',
  '雨后留下透明的足迹',
  '如果时间停在这里',
  '我愿记住每一次呼吸',
  '远方传来熟悉的旋律',
  '像昨夜梦里温柔的话语',
  '当世界忽然变得安静',
  '我听见心中仍有回音',
  '走过四季变换的风景',
  '收藏每段平凡的光阴',
  '就算明天依然有风雨',
  '也要向着光亮继续行',
  '岁月把故事写进眼睛',
  '微笑把悲伤轻轻抚平',
  '在漫天星辰降临之前',
  '把愿望交给新的黎明',
];

const CHORUS_LINES = [
  '我们一起唱到黎明',
  '让歌声穿过云层',
  '不管多远多靠近',
  '心的方向始终坚定',
  '我们一起唱到黎明',
  '把梦想握在手心',
];

const LATIN_LINES = Object.freeze(
  Array.from({ length: 48 }, (_, index) => `English lyric line ${index} stays latin`),
);

const LYRIC_LINES = Object.freeze([
  ...VERSE_LINES,
  ...Array.from({ length: CHORUS_REPETITIONS }, () => CHORUS_LINES).flat(),
]);

const ENGINE_CASES = [
  {
    name: 'chineseCantonese',
    script: 'chinese',
    lines: ['佢哋今日好开心', '佢哋今日好开心'],
    options: { dialect: 'cantonese' },
  },
  { name: 'korean', script: 'korean', lines: ['안녕하세요', '안녕하세요'] },
  { name: 'cyrillicRussian', script: 'cyrillic', lines: ['Привет мир', 'Привет мир'] },
  { name: 'cyrillicUkrainian', script: 'cyrillic', lines: ['Привіт світ', 'Привіт світ'] },
  { name: 'devanagari', script: 'devanagari', lines: ['नमस्ते', 'नमस्ते'] },
  { name: 'gujarati', script: 'gujarati', lines: ['નમસ્તે', 'નમસ્તે'] },
  { name: 'gurmukhi', script: 'gurmukhi', lines: ['ਨਮਸਤੇ', 'ਨਮਸਤੇ'] },
  { name: 'telugu', script: 'telugu', lines: ['నమస్తే', 'నమస్తే'] },
  { name: 'kannada', script: 'kannada', lines: ['ನಮಸ್ತೇ', 'ನಮಸ್ತೇ'] },
  { name: 'odia', script: 'odia', lines: ['ନମସ୍ତେ', 'ନମସ୍ତେ'] },
  { name: 'tamil', script: 'tamil', lines: ['வணக்கம்', 'வணக்கம்'] },
  { name: 'thai', script: 'thai', lines: ['สวัสดี', 'สวัสดี'] },
];

const round = (value) => Number(value.toFixed(9));

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMsPerOp = sorted[Math.floor(sorted.length / 2)];
  return {
    medianMsPerOp: round(medianMsPerOp),
    minMsPerOp: round(sorted[0]),
    opsPerSecond: Math.round(1000 / medianMsPerOp),
  };
}

function measureSync(iterations, operation) {
  const samples = [];
  for (let roundIndex = 0; roundIndex < ROUNDS; roundIndex += 1) {
    let sink;
    const start = performance.now();
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      sink = operation();
    }
    samples.push((performance.now() - start) / iterations);
    if (sink === undefined) throw new Error('benchmark operation returned undefined');
  }
  return summarize(samples);
}

async function measureAsync(iterations, operation) {
  const samples = [];
  for (let roundIndex = 0; roundIndex < ROUNDS; roundIndex += 1) {
    let sink;
    const start = performance.now();
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      sink = await operation();
    }
    samples.push((performance.now() - start) / iterations);
    if (sink === undefined) throw new Error('benchmark operation returned undefined');
  }
  return summarize(samples);
}

function legacyVerifyKuromojiDictDir(dictDir) {
  const missing = KUROMOJI_DICT_FILES.filter((file) => !existsSync(join(dictDir, file)));
  if (missing.length > 0) {
    throw new Error(`Kuromoji dictionary at ${dictDir} is missing: ${missing.join(', ')}.`);
  }
  return dictDir;
}

const started = performance.now();

for (let iteration = 0; iteration < 1_000; iteration += 1) {
  detectScript(LYRIC_LINES);
  isLatinScript(LYRIC_LINES);
}

const romanizer = createRomanizer();
await romanizer.warmup([
  'chinese',
  'korean',
  'cyrillic',
  'devanagari',
  'gujarati',
  'gurmukhi',
  'telugu',
  'kannada',
  'odia',
  'tamil',
  'thai',
]);

const warmCheck = await romanizer.romanizeLines(LYRIC_LINES, { script: 'chinese' });
if (warmCheck.lines.length !== LYRIC_LINES.length) {
  throw new Error('warm romanizeLines returned the wrong line count');
}

const results = {
  detectScript: measureSync(DETECTION_ITERATIONS, () => detectScript(LYRIC_LINES)),
  isLatinScript: measureSync(DETECTION_ITERATIONS, () => isLatinScript(LATIN_LINES)),
  romanizeLinesChineseChorus: await measureAsync(CHORUS_ITERATIONS, () =>
    romanizer.romanizeLines(LYRIC_LINES, { script: 'chinese' }),
  ),
};

for (const testCase of ENGINE_CASES) {
  results[`romanizeLines.${testCase.name}`] = await measureAsync(ENGINE_ITERATIONS, () =>
    romanizer.romanizeLines(testCase.lines, {
      script: testCase.script,
      ...testCase.options,
    }),
  );
}

const fallbackRomanizer = createRomanizer({
  engines: {
    thai: () => {
      throw new Error('forced benchmark failure');
    },
  },
});
results.romanizeLinesForcedFallback = await measureAsync(FALLBACK_ITERATIONS, () =>
  fallbackRomanizer.romanizeLines(['สวัสดี', 'ชาวโลก'], { script: 'thai' }),
);

for (let iteration = 0; iteration < 20; iteration += 1) {
  resolveKuromojiDictDir();
}
results.resolveKuromojiDictDirCached = measureSync(DICT_CACHED_ITERATIONS, () =>
  resolveKuromojiDictDir(),
);

const dictDir = resolveKuromojiDictDir();
const verifyUncached =
  typeof dictModule.verifyKuromojiDictDir === 'function'
    ? () => dictModule.verifyKuromojiDictDir()
    : () => legacyVerifyKuromojiDictDir(dictDir);
verifyUncached();
results.verifyKuromojiDictDirUncached = measureSync(DICT_VERIFY_ITERATIONS, verifyUncached);

const result = {
  config: {
    node: process.version,
    rounds: ROUNDS,
    detectionIterations: DETECTION_ITERATIONS,
    chorusIterations: CHORUS_ITERATIONS,
    engineIterations: ENGINE_ITERATIONS,
    fallbackIterations: FALLBACK_ITERATIONS,
    dictCachedIterations: DICT_CACHED_ITERATIONS,
    dictVerifyIterations: DICT_VERIFY_ITERATIONS,
    lyricLines: LYRIC_LINES.length,
    chorusRepetitions: CHORUS_REPETITIONS,
    chorusLines: CHORUS_LINES.length * CHORUS_REPETITIONS,
    chorusLineRatio: (CHORUS_LINES.length * CHORUS_REPETITIONS) / LYRIC_LINES.length,
    romanizeEngineState: 'warm',
    targets: {
      verifyKuromojiDictDirUncached: { minSpeedup: 1.3 },
      resolveKuromojiDictDirCached: { minSpeedup: 0.95 },
    },
  },
  results,
  totalMs: round(performance.now() - started),
};

console.log(JSON.stringify(result, null, 2));
