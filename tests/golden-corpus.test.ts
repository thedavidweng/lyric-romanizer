import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vite-plus/test';
import { createRomanizer } from '../src/romanizer.js';
import { UnsupportedRomanizationError, type ScriptType } from '../src/types.js';

vi.mock('@sglkc/kuroshiro-analyzer-kuromoji', () => ({
  default: class MockKuromojiAnalyzer {},
}));

vi.mock('@sglkc/kuroshiro', () => ({
  default: class MockKuroshiro {
    init = vi.fn(async () => undefined);
    convert = vi.fn(async (line: string) => (line === 'ありがとう' ? 'arigatou' : `jp:${line}`));
  },
}));

type GoldenExpectation = {
  script: ScriptType;
  lines: string[];
  fallbacks: boolean[];
};

type GoldenCase = {
  name: string;
  script?: ScriptType;
  dialect?: 'mandarin' | 'cantonese';
  lines: string[];
  expected?: GoldenExpectation;
  expectedError?: { name: string; script: ScriptType };
  forceEngineFailure?: boolean;
  skipInSmoke?: string;
};

const corpus = JSON.parse(
  readFileSync(new URL('./fixtures/romanization-golden.json', import.meta.url), 'utf8'),
) as { version: number; cases: GoldenCase[] };

const LOCAL_SCRIPT_CASES = [
  'japanese',
  'chinese-mandarin',
  'korean',
  'cyrillic-russian',
  'devanagari',
  'gujarati',
  'gurmukhi',
  'telugu',
  'kannada',
  'odia',
  'tamil',
  'thai',
];

describe('romanization golden corpus', () => {
  it('covers every built-in local script and the contract edge cases', () => {
    expect(corpus.version).toBe(1);
    for (const name of [
      ...LOCAL_SCRIPT_CASES,
      'chinese-cantonese',
      'cyrillic-ukrainian',
      'latin-noop',
      'pinned-script-mixed-latin-chinese',
      'repeated-chorus',
      'forced-fallback-shape',
      'unsupported-arabic-autodetected',
      'pinned-unsupported-latin',
    ]) {
      expect(
        corpus.cases.some((testCase) => testCase.name === name),
        name,
      ).toBe(true);
    }
    const chorus = corpus.cases.find((testCase) => testCase.name === 'repeated-chorus');
    expect(chorus?.lines.length).toBeGreaterThan(new Set(chorus?.lines).size);
  });

  for (const testCase of corpus.cases) {
    it(testCase.name, async () => {
      const romanizer = createRomanizer({
        engines: testCase.forceEngineFailure
          ? {
              thai: () => {
                throw new Error('forced golden-corpus failure');
              },
            }
          : undefined,
      });
      const options = { script: testCase.script, dialect: testCase.dialect };

      if (testCase.expectedError) {
        let caught: unknown;
        try {
          await romanizer.romanizeLines(testCase.lines, options);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(UnsupportedRomanizationError);
        expect((caught as UnsupportedRomanizationError).script).toBe(testCase.expectedError.script);
        return;
      }

      const result = await romanizer.romanizeLines(testCase.lines, options);
      expect(result).toEqual(testCase.expected);
    });
  }
});
