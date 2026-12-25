// Benchmarks warm built-in engines in batches of 20 unique lines.
// Capture baseline with: node scripts/bench-engines.mjs --baseline /tmp/engines-baseline.json
// Compare after changes with: node scripts/bench-engines.mjs --compare /tmp/engines-baseline.json
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const distIndex = new URL('../dist/index.js', import.meta.url);
if (!existsSync(distIndex)) {
  console.error('bench-engines FAILED: dist is missing; run `bun run build` first');
  process.exit(1);
}

const { createDefaultEngines } = await import('../dist/engines.js');
const { resolveKuromojiDictDir } = await import('../dist/dict.js');

const args = process.argv.slice(2);
const baselineIndex = args.indexOf('--baseline');
const compareIndex = args.indexOf('--compare');
const baselineMode = baselineIndex !== -1;
const baselinePath = baselineMode
  ? args[baselineIndex + 1] && !args[baselineIndex + 1].startsWith('--')
    ? args[baselineIndex + 1]
    : 'bench-engines-baseline.json'
  : undefined;
const comparePath =
  compareIndex !== -1 && args[compareIndex + 1] && !args[compareIndex + 1].startsWith('--')
    ? args[compareIndex + 1]
    : baselineMode
      ? undefined
      : 'bench-engines-baseline.json';

const ROUNDS = 9;
const ITERATIONS = 25;
const WARMUP_BATCHES = 20;
const TARGETS = {
  thai: 0.15,
  korean: 0.065,
};

const rotate = (words, count, joiner = ' ') =>
  Array.from(
    { length: count },
    (_, index) =>
      `${[0, 3, 7].map((offset) => words[(index + offset) % words.length]).join(joiner)} ${index}`,
  );

const CASES = {
  thai: rotate(
    [
      'สวัสดีครับ',
      'รักเธอทุกวัน',
      'คิดถึงคนดี',
      'เพลงของเรา',
      'หัวใจยังเต้น',
      'เมืองไทยสวยงาม',
      'วันนี้ฟ้าใส',
      'เธอคือดาว',
      'ฝันไปไกล',
      'โลกยังหมุน',
    ],
    20,
  ),
  korean: rotate(
    [
      '안녕하세요',
      '사랑해요',
      '노래를불러요',
      '마음속에',
      '밝은별빛',
      '오늘도함께',
      '하늘아래',
      '꿈을향해',
      '세상을노래해',
      '영원히너와',
    ],
    20,
  ),
  'chinese-mandarin': {
    script: 'chinese',
    lines: rotate(
      [
        '月色照亮海面',
        '晚风吹过街道',
        '回忆折成纸船',
        '星光落在心上',
        '雨后留下足迹',
        '梦想握在手心',
      ],
      20,
      '，',
    ),
  },
  'chinese-cantonese': {
    script: 'chinese',
    dialect: 'cantonese',
    lines: rotate(['佢哋今晚唱歌', '我哋一齊前行', '呢座城市發夢', '心入面有星光'], 20, '，'),
  },
  cyrillic: rotate(
    ['Привет дорогой', 'Песня летит высоко', 'Сердце помнит свет', 'Ночь поёт тихо'],
    20,
  ),
  devanagari: rotate(
    ['नमस्ते मेरे दोस्त', 'गीत आकाश तक', 'हृदय में प्रकाश', 'रात शांत गाती है'],
    20,
  ),
  tamil: rotate(['வணக்கம் நண்பரே', 'பாடல் வானம் தொடும்', 'இதயத்தில் ஒளி', 'இரவு மெல்ல பாடும்'], 20),
  japanese: rotate(
    ['ありがとう世界', '月明かりの下で', '歌声は空へ', '心に光を灯す', '静かな夜の夢'],
    20,
  ),
};

for (const [name, lines] of Object.entries(CASES)) {
  const count = Array.isArray(lines) ? lines.length : lines.lines.length;
  if (count !== 20 || new Set(Array.isArray(lines) ? lines : lines.lines).size !== 20) {
    throw new Error(`${name} must contain exactly 20 unique lines`);
  }
}

const round = (value) => Number(value.toFixed(6));

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    medianMsPer20Lines: round(sorted[Math.floor(sorted.length / 2)]),
    minMsPer20Lines: round(sorted[0]),
  };
}

async function measureCase(name, config) {
  const script = config.script ?? name;
  const lines = config.lines ?? config;
  const dialect = config.dialect ?? 'mandarin';
  const engines = createDefaultEngines(resolveKuromojiDictDir());
  const entry = engines[script];
  if (!entry) throw new Error(`${name} has no built-in engine`);
  const runBatch = async () => {
    let length = 0;
    for (const line of lines) {
      const result = entry.romanize(line, { dialect });
      length += (result instanceof Promise ? await result : result).length;
    }
    return length;
  };
  await entry.warmup();
  for (let warmup = 0; warmup < WARMUP_BATCHES; warmup += 1) await runBatch();
  if ((await runBatch()) <= 0) throw new Error(`${name} warm check failed`);

  const samples = [];
  for (let roundIndex = 0; roundIndex < ROUNDS; roundIndex += 1) {
    let sink;
    const start = performance.now();
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      sink = await runBatch();
    }
    samples.push((performance.now() - start) / ITERATIONS);
    if (sink <= 0) throw new Error(`${name} returned empty output`);
  }
  return [
    name,
    { script, dialect: config.dialect, ...summarize(samples), targetMsPer20Lines: TARGETS[name] },
  ];
}

const started = performance.now();
const entries = [];
for (const [name, config] of Object.entries(CASES)) {
  entries.push(await measureCase(name, config));
}

const result = {
  mode: baselineMode ? 'baseline' : 'current',
  config: {
    node: process.version,
    rounds: ROUNDS,
    iterationsPerRound: ITERATIONS,
    uniqueLinesPerOp: 20,
  },
  results: Object.fromEntries(entries),
  totalMs: round(performance.now() - started),
};

if (!baselineMode && comparePath && existsSync(comparePath)) {
  const baseline = JSON.parse(readFileSync(comparePath, 'utf8'));
  result.comparison = Object.fromEntries(
    entries.map(([name, current]) => {
      const beforeMedian = baseline.results?.[name]?.medianMsPer20Lines;
      const beforeMin = baseline.results?.[name]?.minMsPer20Lines;
      return [
        name,
        beforeMedian === undefined || beforeMin === undefined
          ? undefined
          : {
              beforeMedianMsPer20Lines: beforeMedian,
              afterMedianMsPer20Lines: current.medianMsPer20Lines,
              beforeMinMsPer20Lines: beforeMin,
              afterMinMsPer20Lines: current.minMsPer20Lines,
              speedup: round(beforeMin / current.minMsPer20Lines),
              regression: round(current.minMsPer20Lines / beforeMin),
            },
      ];
    }),
  );
}

if (baselineMode && baselinePath)
  writeFileSync(baselinePath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
