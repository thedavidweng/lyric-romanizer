import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const distIndex = new URL('../dist/index.js', import.meta.url);
if (!existsSync(distIndex)) {
  console.error('bench-pipeline FAILED: dist is missing; run `bun run build` first');
  process.exit(1);
}

const { createRomanizer } = await import('../dist/index.js');
const baselineMode = process.argv.includes('--baseline');

const ROUNDS = 7;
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
const CHINESE_48_LINES = Object.freeze([
  ...VERSE_LINES,
  ...Array.from({ length: 4 }, () => CHORUS_LINES).flat(),
]);
const CHINESE_20_IDENTICAL_LINES = Object.freeze(Array(20).fill('我们一起唱到黎明'));
const COLD_UNIQUE_ROUNDS = 300 * ROUNDS + 100;
const COLD_CHINESE_BATCHES = Object.freeze(
  Array.from({ length: COLD_UNIQUE_ROUNDS }, (_, batch) =>
    Object.freeze(
      Array.from({ length: 48 }, (_, line) => `冷批歌词第${batch}批第${line}行月色照亮海面`),
    ),
  ),
);

const round = (value) => Number(value.toFixed(6));

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMsPerOp = sorted[Math.floor(sorted.length / 2)];
  return {
    medianMsPerOp: round(medianMsPerOp),
    minMsPerOp: round(sorted[0]),
    maxMsPerOp: round(sorted[sorted.length - 1]),
  };
}

async function measureAsync(iterations, operation) {
  const samples = [];
  for (let roundIndex = 0; roundIndex < ROUNDS; roundIndex += 1) {
    let sink;
    const start = performance.now();
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      sink = await operation(iteration);
    }
    samples.push((performance.now() - start) / iterations);
    if (sink === undefined) throw new Error('benchmark operation returned undefined');
  }
  return summarize(samples);
}

async function measureRepeatedBatch(name, lines, script, iterations) {
  const romanizer = createRomanizer();
  await romanizer.warmup(script);
  const expectedLines = lines.length;
  const prime = await romanizer.romanizeLines(lines, { script });
  if (prime.lines.length !== expectedLines || prime.fallbacks.some(Boolean)) {
    throw new Error(`${name} priming returned an unexpected result`);
  }
  for (let iteration = 0; iteration < 2_000; iteration += 1) {
    await romanizer.romanizeLines(lines, { script });
  }
  return measureAsync(iterations, async () => {
    const result = await romanizer.romanizeLines(lines, { script });
    if (result.lines.length !== expectedLines) throw new Error(`${name} returned wrong line count`);
    return result;
  });
}

async function measureColdUniqueChinese(iterations) {
  const romanizer = createRomanizer();
  await romanizer.warmup('chinese');
  let batchIndex = 0;
  for (let iteration = 0; iteration < 100; iteration += 1) {
    await romanizer.romanizeLines(COLD_CHINESE_BATCHES[batchIndex], { script: 'chinese' });
    batchIndex += 1;
  }
  return measureAsync(iterations, async () => {
    const lines = COLD_CHINESE_BATCHES[batchIndex];
    batchIndex += 1;
    const result = await romanizer.romanizeLines(lines, { script: 'chinese' });
    if (result.lines.length !== lines.length)
      throw new Error('cold batch returned wrong line count');
    return result;
  });
}

const started = performance.now();
const results = {
  chineseRepeated48LineBatch: await measureRepeatedBatch(
    'chineseRepeated48LineBatch',
    CHINESE_48_LINES,
    'chinese',
    1_000,
  ),
  chinese20IdenticalLines: await measureRepeatedBatch(
    'chinese20IdenticalLines',
    CHINESE_20_IDENTICAL_LINES,
    'chinese',
    2_000,
  ),
  koreanRepeatedSingleLine: await measureRepeatedBatch(
    'koreanRepeatedSingleLine',
    ['안녕하세요'],
    'korean',
    20_000,
  ),
  thaiRepeatedSingleLine: await measureRepeatedBatch(
    'thaiRepeatedSingleLine',
    ['สวัสดี'],
    'thai',
    1_000,
  ),
  chineseColdUnique48LineBatch: await measureColdUniqueChinese(300),
};

console.log(
  JSON.stringify(
    {
      mode: baselineMode ? 'baseline' : 'candidate',
      config: {
        node: process.version,
        rounds: ROUNDS,
        chinese48Iterations: 1_000,
        chinese20Iterations: 2_000,
        koreanIterations: 20_000,
        thaiIterations: 1_000,
        coldUniqueIterations: 300,
      },
      results,
      totalMs: round(performance.now() - started),
    },
    null,
    2,
  ),
);
