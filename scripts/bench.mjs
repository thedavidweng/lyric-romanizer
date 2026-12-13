// Benchmarks the published build with fixed inputs and iteration counts.
// Run after `bun run build`: node scripts/bench.mjs
import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const distIndex = new URL('../dist/index.js', import.meta.url);
const distDict = new URL('../dist/dict.js', import.meta.url);
if (!existsSync(distIndex) || !existsSync(distDict)) {
  console.error('bench FAILED: dist is missing; run `bun run build` first');
  process.exit(1);
}

const { createRomanizer, detectScript, isLatinScript } = await import('../dist/index.js');
const { resolveKuromojiDictDir } = await import('../dist/dict.js');

const ROUNDS = 5;
const DETECTION_ITERATIONS = 20_000;
const ROMANIZE_ITERATIONS = 100;
const DICT_ITERATIONS = 500;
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

const LYRIC_LINES = Object.freeze([
  ...VERSE_LINES,
  ...Array.from({ length: CHORUS_REPETITIONS }, () => CHORUS_LINES).flat(),
]);

const round = (value) => Number(value.toFixed(6));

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

const started = performance.now();

for (let iteration = 0; iteration < 1_000; iteration += 1) {
  detectScript(LYRIC_LINES);
  isLatinScript(LYRIC_LINES);
}
const detectScriptResult = measureSync(DETECTION_ITERATIONS, () => detectScript(LYRIC_LINES));
const isLatinScriptResult = measureSync(DETECTION_ITERATIONS, () => isLatinScript(LYRIC_LINES));

const romanizer = createRomanizer();
await romanizer.warmup('chinese');
const warmCheck = await romanizer.romanizeLines(LYRIC_LINES, { script: 'chinese' });
if (warmCheck.lines.length !== LYRIC_LINES.length) {
  throw new Error('warm romanizeLines returned the wrong line count');
}
const romanizeLinesResult = await measureAsync(ROMANIZE_ITERATIONS, () =>
  romanizer.romanizeLines(LYRIC_LINES, { script: 'chinese' }),
);

for (let iteration = 0; iteration < 20; iteration += 1) {
  resolveKuromojiDictDir();
}
const dictResult = measureSync(DICT_ITERATIONS, () => resolveKuromojiDictDir());

const result = {
  config: {
    node: process.version,
    rounds: ROUNDS,
    detectionIterations: DETECTION_ITERATIONS,
    romanizeIterations: ROMANIZE_ITERATIONS,
    dictIterations: DICT_ITERATIONS,
    lyricLines: LYRIC_LINES.length,
    chorusRepetitions: CHORUS_REPETITIONS,
    chorusLines: CHORUS_LINES.length * CHORUS_REPETITIONS,
    chorusLineRatio: (CHORUS_LINES.length * CHORUS_REPETITIONS) / LYRIC_LINES.length,
    romanizeScript: 'chinese',
    romanizeEngineState: 'warm',
  },
  results: {
    detectScript: detectScriptResult,
    isLatinScript: isLatinScriptResult,
    romanizeLines: {
      ...romanizeLinesResult,
      linesPerOp: LYRIC_LINES.length,
    },
    resolveKuromojiDictDir: dictResult,
  },
  totalMs: round(performance.now() - started),
};

console.log(JSON.stringify(result, null, 2));
