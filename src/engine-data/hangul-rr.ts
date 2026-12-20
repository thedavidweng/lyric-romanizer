/* RR lookup data derived from @romanize/korean v0.1.3 (MIT). */

const CHOSEONG = [
  'g',
  'kk',
  'n',
  'd',
  'tt',
  'r',
  'm',
  'b',
  'pp',
  's',
  'ss',
  '',
  'j',
  'jj',
  'ch',
  'k',
  't',
  'p',
  'h',
] as const;
const JUNGSEONG = [
  'a',
  'ae',
  'ya',
  'yae',
  'eo',
  'e',
  'yeo',
  'ye',
  'o',
  'wa',
  'wae',
  'oe',
  'yo',
  'u',
  'wo',
  'we',
  'wi',
  'yu',
  'eu',
  'ui',
  'i',
] as const;
const JONGSEONG = [
  '',
  'k',
  'k',
  'k',
  'n',
  'n',
  'n',
  't',
  'l',
  'l',
  'l',
  'l',
  'l',
  'l',
  'l',
  'l',
  'm',
  'p',
  'p',
  't',
  't',
  'ng',
  't',
  't',
  'k',
  't',
  'p',
  't',
] as const;
const JONGSEONG_NEXT: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  1: { 2: 'ngn', 5: 'ngn', 6: 'ngm', 11: 'g', 18: 'k' },
  2: { 11: 'kk' },
  3: { 2: 'ngn', 5: 'ngn', 6: 'ngm', 11: 'ks', 18: 'k' },
  4: { 5: 'll' },
  5: { 2: 'nn', 5: 'nn', 6: 'nm', 11: 'nj', 18: 'ch' },
  6: { 0: 'nk', 2: 'nn', 5: 'nn', 6: 'nm', 7: 'nb', 11: 'nh', 18: 'ch' },
  7: { 2: 'nn', 5: 'nn', 6: 'nm', 11: 'j', 18: 'ch' },
  8: { 11: 'r' },
  9: { 11: 'lg' },
  10: { 11: 'lm' },
  11: { 11: 'lb' },
  12: { 11: 'ls' },
  13: { 11: 'lt' },
  14: { 11: 'lp' },
  15: { 11: 'lh' },
  17: { 2: 'mn', 5: 'mn', 6: 'mm', 11: 'b', 18: 'p' },
  18: { 11: 'ps' },
  19: { 2: 'nn', 5: 'nn', 6: 'nm', 11: 's' },
  20: { 11: 'ss' },
  22: { 2: 'nn', 5: 'nn', 6: 'nm', 11: 'j', 18: 'ch' },
  23: { 2: 'nn', 5: 'nn', 6: 'nm', 11: 'ch', 18: 'ch' },
  25: { 2: 'nn', 5: 'nn', 6: 'nm', 18: 'ch' },
  27: {
    0: 'k',
    1: 'kk',
    2: 'nn',
    3: 't',
    4: 'tt',
    5: 'nn',
    6: 'nm',
    7: 'p',
    8: 'pp',
    9: 's',
    10: 'ss',
    11: 'h',
    12: 'ch',
    13: 'jj',
    16: 't',
    18: 'h',
  },
};

const HANGUL_SYLLABLE_START = 0xac00;
const HANGUL_SYLLABLE_END = 0xd7a3;
const HANGUL_TREE_END = 0xd7af;
const MEDIAL_BLOCK = 21 * 28;

function isAcceptedCodePoint(code: number): boolean {
  return (
    code <= 0x7f ||
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x3130 && code <= 0x318f) ||
    (code >= 0xac00 && code <= HANGUL_TREE_END) ||
    (code >= 0xa960 && code <= 0xa97f) ||
    (code >= 0xd7b0 && code <= 0xd7ff)
  );
}

export function romanizeHangulRR(input: string): string {
  for (const char of input) {
    if (!isAcceptedCodePoint(char.codePointAt(0) ?? 0)) throw new Error('Not a Hangul string');
  }

  let output = '';
  let pendingFinal = 0;

  const flushFinal = () => {
    if (pendingFinal !== 0) {
      output += JONGSEONG[pendingFinal];
      pendingFinal = 0;
    }
  };
  const initialToken = (initial: number) => {
    if (pendingFinal !== 0) {
      const assimilated = JONGSEONG_NEXT[pendingFinal]?.[initial];
      output += assimilated ?? JONGSEONG[pendingFinal] + CHOSEONG[initial];
      pendingFinal = 0;
      return;
    }
    output += CHOSEONG[initial];
  };

  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code >= HANGUL_SYLLABLE_START && code <= HANGUL_TREE_END) {
      if (code > HANGUL_SYLLABLE_END) {
        throw new Error(`Invalid Hangul Syllable "${input[index]}"`);
      }
      const syllable = code - HANGUL_SYLLABLE_START;
      const initial = Math.floor(syllable / MEDIAL_BLOCK);
      const medial = Math.floor((syllable % MEDIAL_BLOCK) / 28);
      const final = syllable % 28;
      initialToken(initial);
      output += JUNGSEONG[medial];
      if (final !== 0) {
        flushFinal();
        pendingFinal = final;
      }
    } else if (code >= 0x1100 && code <= 0x1112) {
      initialToken(code - 0x1100);
    } else if (code >= 0x1161 && code <= 0x1175) {
      flushFinal();
      output += JUNGSEONG[code - 0x1161];
    } else if (code >= 0x11a8 && code <= 0x11c2) {
      flushFinal();
      pendingFinal = code - 0x11a7;
    } else {
      flushFinal();
      output += input[index];
    }
  }
  flushFinal();
  return output;
}

export default romanizeHangulRR;
