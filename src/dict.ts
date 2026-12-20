import { readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/** Kuromoji package that ships the Japanese dictionary. */
export const KUROMOJI_PACKAGE = '@sglkc/kuromoji' as const;

/** Files the Japanese engine fetches from `japaneseDictPath`. */
export const KUROMOJI_DICT_FILES = [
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
] as const;

const KUROMOJI_DICT_FILE_SET: Set<string> = new Set(KUROMOJI_DICT_FILES);

let resolvedDictDir: string | undefined;
let cachedDictDir: string | undefined;

function resolveFrom(base: string, pkg: string): string {
  try {
    return createRequire(base).resolve(pkg);
  } catch (error) {
    throw new Error(`Failed to resolve ${pkg} while locating the kuromoji dictionary.`, {
      cause: error,
    });
  }
}

function resolveDictDir(): string {
  if (resolvedDictDir !== undefined) return resolvedDictDir;
  const analyzerEntry = resolveFrom(import.meta.url, '@sglkc/kuroshiro-analyzer-kuromoji');
  const kuromojiEntry = resolveFrom(analyzerEntry, KUROMOJI_PACKAGE);
  resolvedDictDir = resolve(dirname(kuromojiEntry), '..', 'dict');
  return resolvedDictDir;
}

/**
 * Verify every kuromoji dictionary file with one directory read.
 * Resolution starts from the analyzer so pnpm layouts find its dependency.
 */
export function verifyKuromojiDictDir(): string {
  const dictDir = resolveDictDir();
  const entries = new Set<string>();
  try {
    for (const entry of readdirSync(dictDir, { withFileTypes: true })) {
      if (!KUROMOJI_DICT_FILE_SET.has(entry.name)) continue;
      if (!entry.isSymbolicLink()) {
        entries.add(entry.name);
        continue;
      }
      try {
        statSync(join(dictDir, entry.name));
        entries.add(entry.name);
      } catch {
        // Broken symlinks stay absent, matching existsSync semantics.
      }
    }
  } catch {
    // An unreadable directory leaves every required file missing.
  }
  const missing = KUROMOJI_DICT_FILES.filter((file) => !entries.has(file));
  if (missing.length > 0) {
    throw new Error(`Kuromoji dictionary at ${dictDir} is missing: ${missing.join(', ')}.`);
  }
  return dictDir;
}

/**
 * Absolute path of the kuromoji `dict/` directory in this installation.
 * Node/build-time only: do not import from the main entry or browser bundles.
 */
export function resolveKuromojiDictDir(): string {
  if (cachedDictDir !== undefined) {
    return cachedDictDir;
  }

  cachedDictDir = verifyKuromojiDictDir();
  return cachedDictDir;
}
