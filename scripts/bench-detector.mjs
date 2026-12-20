// Benchmarks detector hot paths against dist. Capture a baseline with
// `--baseline[=path]`, then compare it later with `--compare[=path]`.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDetector = resolve(repoRoot, 'dist/detector.js');
if (!existsSync(distDetector)) {
  console.error('bench-detector FAILED: dist is missing; run `bun run build` first');
  process.exit(1);
}

const { detectScript, isLatinScript } = await import(pathToFileURL(distDetector).href);

const ROUNDS = 9;
const LONG_LENGTH = 12_000;
const round = (value) => Number(value.toFixed(6));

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
  ...Array.from({ length: 4 }, () => CHORUS_LINES).flat(),
]);

const repeatToLength = (unit, length) =>
  unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
const CASES = [
  {
    key: 'longLatin',
    lines: [repeatToLength('Hello world, singing every lyric line together. ', LONG_LENGTH)],
    iterations: 20_000,
  },
  {
    key: 'lyric48',
    lines: LYRIC_LINES,
    iterations: 10_000,
  },
  {
    key: 'denseLongCjk',
    lines: [repeatToLength('你好世界这是一段密集的中文歌词用来测量检测性能', LONG_LENGTH)],
    iterations: 2_000,
  },
  {
    key: 'kanaShortCircuit',
    lines: [...Array.from({ length: 47 }, () => '世界を歌う'), 'こんにちは'],
    iterations: 10_000,
  },
];

for (const testCase of CASES) {
  if (!Array.isArray(testCase.lines) || testCase.lines.some((line) => typeof line !== 'string')) {
    throw new Error(`invalid benchmark input for ${testCase.key}`);
  }
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMsPerOp = sorted[Math.floor(sorted.length / 2)];
  return {
    medianMsPerOp: round(medianMsPerOp),
    minMsPerOp: round(sorted[0]),
    opsPerSecond: Math.round(1000 / medianMsPerOp),
  };
}

function measure(iterations, operation) {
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

function expectedResult(lines) {
  return { script: detectScript(lines), latin: isLatinScript(lines) };
}

function compareMetric(before, after) {
  return {
    beforeMinMsPerOp: before.minMsPerOp,
    afterMinMsPerOp: after.minMsPerOp,
    beforeMedianMsPerOp: before.medianMsPerOp,
    afterMedianMsPerOp: after.medianMsPerOp,
    speedup: round(before.minMsPerOp / after.minMsPerOp),
    regressionPct: round(((after.minMsPerOp - before.minMsPerOp) / before.minMsPerOp) * 100),
  };
}

function validate(results, baseline) {
  const failures = [];
  const comparisons = {};
  for (const testCase of CASES) {
    comparisons[testCase.key] = {};
    for (const fn of ['detectScript', 'isLatinScript']) {
      const metric = results.cases[testCase.key][fn];
      const comparison = baseline
        ? compareMetric(baseline.cases[testCase.key][fn], metric)
        : { afterMinMsPerOp: metric.minMsPerOp };
      comparisons[testCase.key][fn] = comparison;
      if (testCase.key === 'longLatin') {
        const target = fn === 'detectScript' ? 0.0019 : 0.002;
        if (metric.minMsPerOp > target) {
          failures.push(`${testCase.key}.${fn}: ${metric.minMsPerOp}ms exceeds ${target}ms`);
        }
        if (baseline && comparison.speedup < 20) {
          failures.push(`${testCase.key}.${fn}: ${comparison.speedup}x speedup is below 20x`);
        }
      }
      if (
        baseline &&
        (testCase.key === 'lyric48' || testCase.key === 'denseLongCjk') &&
        comparison.regressionPct > 5
      ) {
        failures.push(`${testCase.key}.${fn}: ${comparison.regressionPct}% regression exceeds 5%`);
      }
    }
  }
  return { comparisons, failures };
}

const defaultBaselinePath = resolve(repoRoot, '.bench-detector-baseline.json');
const baselineFlag = process.argv.find(
  (arg) => arg === '--baseline' || arg.startsWith('--baseline='),
);
const compareFlag = process.argv.find((arg) => arg === '--compare' || arg.startsWith('--compare='));
const baselinePath = baselineFlag?.startsWith('--baseline=')
  ? resolve(baselineFlag.slice('--baseline='.length))
  : defaultBaselinePath;
const comparePath = compareFlag?.startsWith('--compare=')
  ? resolve(compareFlag.slice('--compare='.length))
  : defaultBaselinePath;
if (compareFlag && !existsSync(comparePath)) {
  console.error(`bench-detector FAILED: baseline not found at ${comparePath}`);
  process.exit(1);
}

const started = performance.now();
for (const testCase of CASES) {
  for (let iteration = 0; iteration < 500; iteration += 1) {
    detectScript(testCase.lines);
    isLatinScript(testCase.lines);
  }
}

const cases = {};
for (const testCase of CASES) {
  const expected = expectedResult(testCase.lines);
  cases[testCase.key] = {
    iterations: testCase.iterations,
    lineCount: testCase.lines.length,
    utf16Units: testCase.lines.reduce((total, line) => total + line.length, 0),
    expected,
    detectScript: measure(testCase.iterations, () => detectScript(testCase.lines)),
    isLatinScript: measure(testCase.iterations, () => isLatinScript(testCase.lines)),
  };
}

const results = {
  node: process.version,
  rounds: ROUNDS,
  cases,
  totalMs: round(performance.now() - started),
};

let baseline;
if ((compareFlag || !baselineFlag) && existsSync(comparePath)) {
  baseline = JSON.parse(await readFile(comparePath, 'utf8'));
}
const validation = validate(results, baseline);
const report = { ...results, comparisons: validation.comparisons };
console.log(JSON.stringify(report, null, 2));

if (baselineFlag) {
  await writeFile(baselinePath, `${JSON.stringify(results, null, 2)}\n`);
  console.error(`baseline written to ${baselinePath}`);
} else if (validation.failures.length > 0) {
  for (const failure of validation.failures) console.error(`bench-detector FAILED: ${failure}`);
  process.exit(1);
}
