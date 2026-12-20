import { createRequire } from 'node:module';
import { romanize as thaiOracle } from '@dehoist/romanize-thai';
import { describe, expect, it } from 'vite-plus/test';

import { romanizeHangulRR } from '../src/engine-data/hangul-rr.js';
import { romanizeThai, THAI_RULES } from '../src/engine-data/thai-rules.js';

const require = createRequire(import.meta.url);
const { romanize: romanizeKoreanOracle } = require('@romanize/korean') as {
  romanize: (line: string) => string;
};

type Outcome = { text: string } | { error: string };

function outcome(fn: () => string): Outcome {
  try {
    return { text: fn() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function expectKoreanParity(input: string): void {
  expect(outcome(() => romanizeHangulRR(input))).toEqual(
    outcome(() => romanizeKoreanOracle(input)),
  );
}

function expectThaiParity(input: string): void {
  expect(romanizeThai(input)).toBe(thaiOracle(input));
}

function overlappingThaiCases(): string[] {
  const searches = [
    ...new Set(
      THAI_RULES.filter((rule) => rule[2] !== 'r' && rule[0].length > 1).map((rule) => rule[0]),
    ),
  ];
  const cases = new Set<string>();
  for (const left of searches) {
    for (const right of searches) {
      if (left === right) continue;
      for (let length = 1; length < Math.min(left.length, right.length); length += 1) {
        if (left.endsWith(right.slice(0, length))) {
          cases.add(left + right.slice(length));
          break;
        }
      }
    }
  }
  return [...cases];
}

describe('Hangul RR lookup oracle parity', () => {
  it('matches upstream for every Hangul syllable U+AC00..U+D7A3', () => {
    for (let codePoint = 0xac00; codePoint <= 0xd7a3; codePoint += 1) {
      expectKoreanParity(String.fromCharCode(codePoint));
    }
  });

  it('matches upstream for 100k seeded syllable pairs', () => {
    let seed = 0x4c595249;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let iteration = 0; iteration < 100_000; iteration += 1) {
      const first = 0xac00 + Math.floor(random() * 11_172);
      const second = 0xac00 + Math.floor(random() * 11_172);
      expectKoreanParity(String.fromCharCode(first, second));
    }
  });

  it('matches upstream for jamo, punctuation, ASCII, and invalid boundaries', () => {
    const cases = [
      '',
      '각',
      '한국어',
      'ㄱㄲㄴㄷㄹ',
      '㉠㉡㉢',
      '。、〒〠',
      'hello 안녕 123!',
      '않다 밝다 값싼 몫',
      'ᇠᇡᇢ',
      'ꥠꥡꥢ',
      '😀',
      '한😀',
      '\ud7a4',
      '\ud7af',
      '\ud7b0',
      '\u007f',
      '\u0080',
    ];
    for (const input of cases) expectKoreanParity(input);
  });
});

describe('Thai ordered transducer oracle parity', () => {
  it('matches upstream for every ordered rule input', () => {
    const consonants = 'กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ';
    for (const [search, , kind] of THAI_RULES) {
      if (kind === 'r') {
        for (const consonant of consonants) {
          expectThaiParity(
            consonant +
              (search.includes('า')
                ? 'า'
                : search.includes('ง')
                  ? 'ง'
                  : search.includes('ก')
                    ? 'ก'
                    : search.includes('ด')
                      ? 'ด'
                      : search.includes('น')
                        ? 'น'
                        : search.includes('บ')
                          ? 'บ'
                          : 'ม'),
          );
        }
        expectThaiParity(search);
      } else {
        expectThaiParity(search);
      }
    }
  });

  it('matches upstream for every suffix-prefix rule overlap', () => {
    for (const input of overlappingThaiCases()) expectThaiParity(input);
  }, 30_000);

  it('matches upstream when tone deletion is inserted around every rule', () => {
    const searches = [
      ...new Set(
        THAI_RULES.filter((rule) => rule[2] !== 'r' && rule[0].length > 1).map((rule) => rule[0]),
      ),
    ];
    for (const search of searches) {
      for (const tone of ['่', '้']) {
        for (let position = 0; position <= search.length; position += 1) {
          expectThaiParity(search.slice(0, position) + tone + search.slice(position));
        }
      }
    }
  }, 30_000);

  it('matches upstream on adversarial ordering and regex first-match cases', () => {
    const cases = [
      'เรือย',
      'เษา',
      'แตว',
      'แตะ',
      'ไกย',
      'ษัยวย',
      'แกอะ',
      'เฃอเษา',
      'พล้เ',
      'ท่า',
      'ยุ่ง',
      'กงขง',
      'ขงกง',
      'งงง',
      'กกขก',
      'กดขด',
      'กนขน',
      'กบขบ',
      'กมขม',
      '([ก-ฮ])า',
      '([ก-ฮ])(?!\\1)ง(?!ง)',
    ];
    for (const input of cases) expectThaiParity(input);
  });

  it('matches upstream for seeded deletion-heavy lines', () => {
    let seed = 0x54484149;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const alphabet = 'กขคงจชซดตทนบปพฟมยรลวศษสหฮอแเใไาิีื่้ำะ';
    for (let iteration = 0; iteration < 10_000; iteration += 1) {
      let input = '';
      const length = 1 + Math.floor(random() * 25);
      for (let index = 0; index < length; index += 1) {
        input += alphabet[Math.floor(random() * alphabet.length)];
      }
      expectThaiParity(input);
    }
  }, 30_000);
});
