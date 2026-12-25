// Verifies the PUBLISHED build under plain Node ESM — no bundler, no test runner.
// Run after `bun run build`: node scripts/smoke.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const failures = [];
const check = (name, condition, detail) => {
  if (condition) return;
  failures.push(`${name}: ${detail}`);
};

const corpus = JSON.parse(
  readFileSync(new URL('../tests/fixtures/romanization-golden.json', import.meta.url), 'utf8'),
);
const requiredCases = [
  'japanese',
  'chinese-mandarin',
  'chinese-cantonese',
  'korean',
  'cyrillic-russian',
  'cyrillic-ukrainian',
  'devanagari',
  'gujarati',
  'gurmukhi',
  'telugu',
  'kannada',
  'odia',
  'tamil',
  'thai',
  'latin-noop',
  'pinned-script-mixed-latin-chinese',
  'repeated-chorus',
  'forced-fallback-shape',
  'unsupported-arabic-autodetected',
  'unsupported-other-autodetected',
  'pinned-unsupported-latin',
];
for (const name of requiredCases) {
  check(
    `golden:presence:${name}`,
    corpus.cases.some((testCase) => testCase.name === name),
    'missing case',
  );
}
const chorus = corpus.cases.find((testCase) => testCase.name === 'repeated-chorus');
check(
  'golden:repeated-chorus',
  chorus && chorus.lines.length > new Set(chorus.lines).size,
  'repeated chorus lines are not duplicated',
);

const { createRomanizer, detectScript, isLatinScript, requiresExternalRomanization } =
  await import('../dist/index.js');

const warmed = createRomanizer();
await warmed.warmup('latin');
await warmed.warmup(['korean']);
const warmedKorean = await warmed.romanizeLines(['안녕'], { script: 'korean' });
check(
  'warmup:korean',
  warmedKorean.lines[0] === 'annyeong',
  `got ${JSON.stringify(warmedKorean.lines)}`,
);

const romanizer = createRomanizer();
let executedGoldenCases = 0;
await Promise.all(
  corpus.cases
    .filter((testCase) => !testCase.skipInSmoke)
    .map(async (testCase) => {
      const subject = testCase.forceEngineFailure
        ? createRomanizer({
            engines: {
              thai: () => {
                throw new Error('forced golden-corpus failure');
              },
            },
          })
        : romanizer;
      const options = { script: testCase.script, dialect: testCase.dialect };

      if (testCase.expectedError) {
        let caught;
        try {
          await subject.romanizeLines(testCase.lines, options);
        } catch (error) {
          caught = error;
        }
        check(
          `golden:error:${testCase.name}`,
          caught?.name === testCase.expectedError.name &&
            caught?.script === testCase.expectedError.script,
          `expected ${JSON.stringify(testCase.expectedError)}, got ${String(caught)}`,
        );
      } else {
        const result = await subject.romanizeLines(testCase.lines, options);
        check(
          `golden:${testCase.name}`,
          JSON.stringify(result) === JSON.stringify(testCase.expected),
          `expected ${JSON.stringify(testCase.expected)}, got ${JSON.stringify(result)}`,
        );
      }
      executedGoldenCases += 1;
    }),
);

const withAdapter = createRomanizer({ engines: { arabic: (line) => `api:${line}` } });
const adapted = await withAdapter.romanizeLines(['مرحبا']);
check('external:adapter', adapted.lines[0] === 'api:مرحبا', `got ${JSON.stringify(adapted.lines)}`);

check('index:detectScript', detectScript(['สวัสดี']) === 'thai', `got ${detectScript(['สวัสดี'])}`);
check('index:isLatinScript', isLatinScript(['Hello']) === true, 'expected true');
check('index:requiresExternal', requiresExternalRomanization('arabic') === true, 'expected true');

await Promise.all([
  (async () => {
    const detector = await import('../dist/detector.js');
    check(
      'detector:detectScript',
      detector.detectScript(['สวัสดี']) === 'thai',
      'thai detection failed',
    );
    check(
      'detector:classification',
      detector.requiresExternalRomanization('arabic') === true,
      'expected true',
    );
    check('detector:regex', detector.NON_LATIN_SCRIPT_RE.test('สวัสดี') === true, 'expected true');

    const detectorSource = readFileSync(new URL('../dist/detector.js', import.meta.url), 'utf8');
    const detectorImports = detectorSource.match(/^\s*import[\s({]|[^.\w]import\s*\(/gm) ?? [];
    check(
      'detector:engine-free',
      detectorImports.length === 0,
      `dist/detector.js must import nothing (found ${detectorImports.length}: ${detectorImports.join(', ')})`,
    );
  })(),

  (async () => {
    const dict = await import('../dist/dict.js');
    check(
      'dict:package',
      dict.KUROMOJI_PACKAGE === '@sglkc/kuromoji',
      `got ${JSON.stringify(dict.KUROMOJI_PACKAGE)}`,
    );
    check(
      'dict:files',
      Array.isArray(dict.KUROMOJI_DICT_FILES) && dict.KUROMOJI_DICT_FILES.includes('base.dat.gz'),
      'missing base.dat.gz',
    );
    const dictDir = dict.resolveKuromojiDictDir();
    check(
      'dict:resolves',
      typeof dictDir === 'string' && dictDir.includes('kuromoji'),
      `got ${JSON.stringify(dictDir)}`,
    );
    check(
      'dict:verify-export',
      typeof dict.verifyKuromojiDictDir === 'function',
      'missing verifyKuromojiDictDir',
    );
    check('dict:verify', dict.verifyKuromojiDictDir?.() === dictDir, 'verification mismatch');

    const dictSource = readFileSync(new URL('../dist/dict.js', import.meta.url), 'utf8');
    const dictFrom = [...dictSource.matchAll(/from ['"]([^'"]+)['"]/g)].map((match) => match[1]);
    check(
      'dict:node-only',
      dictFrom.length > 0 && dictFrom.every((specifier) => specifier.startsWith('node:')),
      `dist/dict.js may only import node: built-ins (found ${dictFrom.join(', ') || 'none'})`,
    );
  })(),
]);

const negativeControl = spawnSync(
  process.execPath,
  [fileURLToPath(new URL('./bench-report.mjs', import.meta.url)), '--self-test'],
  { encoding: 'utf8' },
);
check(
  'bench-report:negative-control',
  negativeControl.status === 0,
  `${negativeControl.stdout}${negativeControl.stderr}`,
);

if (failures.length > 0) {
  console.error(`smoke FAILED (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `smoke ok — ${executedGoldenCases} golden cases, warmup, fallback/error contracts, three entry points`,
);
