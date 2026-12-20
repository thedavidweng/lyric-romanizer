import { describe, expect, it } from 'vite-plus/test';

import { createRomanizer } from '../src/romanizer.js';

type MemoLeaf = {
  entries: Map<string, unknown>;
  sourceChars: number;
};

type RomanizerInternals = {
  memo: Map<string, Map<string, MemoLeaf>>;
  memoSet: (script: 'chinese', dialect: 'mandarin', line: string, text: string) => void;
};

const internals = (romanizer: unknown): RomanizerInternals => romanizer as RomanizerInternals;

const memoLeaf = (romanizer: unknown, dialect = 'mandarin'): MemoLeaf => {
  const leaf = internals(romanizer).memo.get('chinese')?.get(dialect);
  if (!leaf) throw new Error('missing chinese memo leaf');
  return leaf;
};

describe('romanizeLines pipeline memo', () => {
  it('keys successful results hierarchically by dialect', async () => {
    const romanizer = createRomanizer();

    const mandarin = await romanizer.romanizeLines(['你好'], { script: 'chinese' });
    const cantonese = await romanizer.romanizeLines(['你好'], {
      script: 'chinese',
      dialect: 'cantonese',
    });
    const mandarinAgain = await romanizer.romanizeLines(['你好', '你好'], { script: 'chinese' });

    expect(mandarin.lines).toEqual(['nǐ hǎo']);
    expect(cantonese.lines).toEqual(['nei5 hou2']);
    expect(mandarinAgain.lines).toEqual(['nǐ hǎo', 'nǐ hǎo']);
    expect(memoLeaf(romanizer).entries.has('你好')).toBe(true);
    expect(internals(romanizer).memo.get('chinese')?.has('cantonese')).toBe(false);
  });

  it('bounds each leaf to 512 entries and evicts the least recently used line', async () => {
    const romanizer = createRomanizer();
    const lines = Array.from({ length: 512 }, (_, index) => `记忆测试歌词${index}号`);
    const first = await romanizer.romanizeLines(lines, { script: 'chinese' });
    expect(first.fallbacks?.every((fallback) => fallback === false)).toBe(true);

    await romanizer.romanizeLines([lines[0]], { script: 'chinese' });
    await romanizer.romanizeLines(['记忆测试歌词新行'], { script: 'chinese' });

    const leaf = memoLeaf(romanizer);
    expect(leaf.entries.size).toBe(512);
    expect(leaf.entries.has(lines[0])).toBe(true);
    expect(leaf.entries.has(lines[1])).toBe(false);
    expect(leaf.entries.has('记忆测试歌词新行')).toBe(true);
  });

  it('bounds each leaf to 256k source characters', () => {
    const romanizer = createRomanizer();
    const internal = internals(romanizer);
    for (let index = 0; index < 300; index += 1) {
      internal.memoSet('chinese', 'mandarin', `${index}${'字'.repeat(999)}`, 'out');
    }

    const leaf = memoLeaf(romanizer);
    let sourceChars = 0;
    for (const line of leaf.entries.keys()) sourceChars += line.length;
    expect(leaf.entries.size).toBeLessThanOrEqual(512);
    expect(leaf.sourceChars).toBeLessThanOrEqual(256 * 1024);
    expect(leaf.sourceChars).toBe(sourceChars);
  });
});
