import { beforeEach, describe, expect, it, vi } from 'bun:test';

const hoisted = vi.hoisted(() => {
  const analyzerCtor = vi.fn(function MockKuromojiAnalyzer(this: { opts: unknown }, opts: unknown) {
    this.opts = opts;
  });
  const mockInit = vi.fn(async () => undefined);
  const mockConvert = vi.fn(async (line: string) => `jp:${line}`);
  const mockGetJyutpingText = vi.fn((line: string) => `jyutping:${line}`);
  return { analyzerCtor, mockInit, mockConvert, mockGetJyutpingText };
});

vi.mock('@sglkc/kuroshiro-analyzer-kuromoji', () => ({
  default: hoisted.analyzerCtor,
}));

vi.mock('@sglkc/kuroshiro', () => ({
  default: class MockKuroshiro {
    init = hoisted.mockInit;
    convert = hoisted.mockConvert;
  },
}));

vi.mock('to-jyutping', () => ({
  getJyutpingText: hoisted.mockGetJyutpingText,
  getJyutping: (line: string) => `jyutping:${line}`,
}));

import { createRomanizer } from '../src/romanizer.js';
import { type ScriptType, UnsupportedRomanizationError } from '../src/types.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const LOCAL_ENGINE_GOLDENS: ReadonlyArray<readonly [ScriptType, string, string]> = [
  ['chinese', '你好', 'nǐ hǎo'],
  ['korean', '안녕하세요', 'annyeonghaseyo'],
  ['cyrillic', 'Привет', 'Privet'],
  ['devanagari', 'नमस्ते', 'namaste'],
  ['gujarati', 'નમસ્તે', 'namaste'],
  ['gurmukhi', 'ਨਮਸਤੇ', 'namasate'],
  ['telugu', 'నమస్తే', 'namaste'],
  ['kannada', 'ನಮಸ್ತೇ', 'namaste'],
  ['odia', 'ନମସ୍ତେ', 'namaste'],
  ['tamil', 'வணக்கம்', 'vanakkam'],
  ['thai', 'สวัสดี', 'swasdi'],
];

describe('romanizer', () => {
  it('returns no-op for latin lines', async () => {
    const romanizer = createRomanizer();
    const result = await romanizer.romanizeLines(['Hello world']);
    expect(result.script).toBe('latin');
    expect(result.lines).toEqual(['Hello world']);
  });

  it('romanizes every offline local engine against golden output', async () => {
    const romanizer = createRomanizer();
    const results = await Promise.all(
      LOCAL_ENGINE_GOLDENS.map(([script, input]) => romanizer.romanizeLines([input], { script })),
    );

    expect(results.map((result) => result.lines[0])).toEqual(
      LOCAL_ENGINE_GOLDENS.map(([, , expected]) => expected),
    );
    expect(results.every((result) => result.fallbacks?.[0] === false)).toBe(true);
  });

  it('uses mocked japanese engine and custom dict path', async () => {
    const romanizer = createRomanizer({ japaneseDictPath: 'mock://dict' });
    const output = await romanizer.romanizeLine('ありがとう', { script: 'japanese' });

    expect(output).toBe('jp:ありがとう');
    expect(hoisted.analyzerCtor).toHaveBeenCalledWith({ dictPath: 'mock://dict' });
    expect(hoisted.mockInit).toHaveBeenCalledTimes(1);
    expect(hoisted.mockConvert).toHaveBeenCalledWith('ありがとう', {
      to: 'romaji',
      mode: 'spaced',
    });
  });

  it('throws explicit error for external scripts', async () => {
    const romanizer = createRomanizer();
    await expect(romanizer.romanizeLines(['مرحبا'], { script: 'arabic' })).rejects.toBeInstanceOf(
      UnsupportedRomanizationError,
    );
  });
});

describe('cantonese romanization', () => {
  const romanizer = createRomanizer();

  it('uses Pinyin by default (dialect defaults to mandarin)', async () => {
    const result = await romanizer.romanizeLine('你好世界');
    expect(result).not.toMatch(/^jyutping:/);
    expect(result).not.toMatch(/[\u4E00-\u9FFF]/);
    expect(hoisted.mockGetJyutpingText).not.toHaveBeenCalled();
  });

  it('uses Jyutping when dialect is cantonese', async () => {
    const result = await romanizer.romanizeLine('你好', {
      script: 'chinese',
      dialect: 'cantonese',
    });
    expect(result).toBe('jyutping:你好');
    expect(hoisted.mockGetJyutpingText).toHaveBeenCalledWith('你好');
  });

  it('uses Pinyin when dialect is mandarin', async () => {
    const result = await romanizer.romanizeLine('你好', { script: 'chinese', dialect: 'mandarin' });
    expect(result).not.toMatch(/^jyutping:/);
    expect(hoisted.mockGetJyutpingText).not.toHaveBeenCalled();
  });

  it('forwards dialect option through romanizeLines', async () => {
    const result = await romanizer.romanizeLines(['你好', '世界'], {
      script: 'chinese',
      dialect: 'cantonese',
    });
    expect(result.lines[0]).toBe('jyutping:你好');
    expect(result.lines[1]).toBe('jyutping:世界');
  });

  it('falls back to Pinyin when getJyutpingText returns empty', async () => {
    hoisted.mockGetJyutpingText.mockReturnValueOnce('');
    const result = await romanizer.romanizeLine('你好', {
      script: 'chinese',
      dialect: 'cantonese',
    });
    expect(result).not.toMatch(/^jyutping:/);
    expect(result).not.toMatch(/[\u4E00-\u9FFF]/);
  });

  it('falls back to Pinyin when getJyutpingText throws', async () => {
    hoisted.mockGetJyutpingText.mockImplementationOnce(() => {
      throw new Error('fail');
    });
    const result = await romanizer.romanizeLine('你好', {
      script: 'chinese',
      dialect: 'cantonese',
    });
    expect(result).not.toMatch(/^jyutping:/);
    expect(result).not.toMatch(/[\u4E00-\u9FFF]/);
  });
});
