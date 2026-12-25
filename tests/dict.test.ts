import { describe, expect, it, vi } from 'bun:test';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { KUROMOJI_DICT_FILES, KUROMOJI_PACKAGE, resolveKuromojiDictDir } from '../src/dict.js';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readdirSync: vi.fn(actual.readdirSync),
    statSync: vi.fn(actual.statSync),
  };
});

describe('kuromoji dict packaging contract', () => {
  it('names the package OpenKara currently resolves by hand', () => {
    expect(KUROMOJI_PACKAGE).toBe('@sglkc/kuromoji');
  });

  it('lists the dictionary files the Japanese engine fetches', () => {
    expect([...KUROMOJI_DICT_FILES]).toEqual([
      'base.dat.gz',
      'cc.dat.gz',
      'check.dat.gz',
      'tid.dat.gz',
      'tid_map.dat.gz',
      'tid_pos.dat.gz',
      'unk.dat.gz',
      'unk_char.dat.gz',
      'unk_compat.dat.gz',
      'unk_invoke.dat.gz',
      'unk_map.dat.gz',
      'unk_pos.dat.gz',
    ]);
  });

  it('resolves the installed dictionary directory', () => {
    const dir = resolveKuromojiDictDir();
    expect(dir).toMatch(/kuromoji[/\\]dict$/);
    for (const file of KUROMOJI_DICT_FILES) {
      expect(existsSync(join(dir, file)), `${file} missing from ${dir}`).toBe(true);
    }
  });

  it('memoizes the verified dictionary directory after one readdir', async () => {
    vi.resetModules();
    const readdirMock = vi.mocked(readdirSync);
    readdirMock.mockClear();
    const dict = await import('../src/dict.js');

    try {
      const first = dict.resolveKuromojiDictDir();
      expect(readdirMock).toHaveBeenCalledTimes(1);
      expect(dict.resolveKuromojiDictDir()).toBe(first);
      expect(dict.resolveKuromojiDictDir()).toBe(first);
      expect(readdirMock).toHaveBeenCalledTimes(1);
    } finally {
      readdirMock.mockClear();
      vi.resetModules();
    }
  });

  it('revalidates through verifyKuromojiDictDir without dropping memoized resolution', async () => {
    vi.resetModules();
    const readdirMock = vi.mocked(readdirSync);
    readdirMock.mockClear();
    const dict = await import('../src/dict.js');

    try {
      const first = dict.verifyKuromojiDictDir();
      const second = dict.verifyKuromojiDictDir();
      expect(second).toBe(first);
      expect(readdirMock).toHaveBeenCalledTimes(2);
      expect(dict.resolveKuromojiDictDir()).toBe(first);
      expect(readdirMock).toHaveBeenCalledTimes(3);
    } finally {
      readdirMock.mockClear();
      vi.resetModules();
    }
  });
  it('treats a broken dictionary symlink as missing', async () => {
    vi.resetModules();
    const readdirMock = vi.mocked(readdirSync);
    const statMock = vi.mocked(statSync);
    readdirMock.mockClear();
    statMock.mockClear();
    const entries = KUROMOJI_DICT_FILES.map((file) => ({
      name: file,
      isSymbolicLink: () => file === 'base.dat.gz',
    }));

    try {
      readdirMock.mockReturnValueOnce(entries as unknown as ReturnType<typeof readdirSync>);
      statMock.mockImplementationOnce(() => {
        throw new Error('broken symlink');
      });
      const dict = await import('../src/dict.js');
      expect(() => dict.verifyKuromojiDictDir()).toThrow('missing: base.dat.gz');
    } finally {
      readdirMock.mockClear();
      statMock.mockClear();
      vi.resetModules();
    }
  });
});
