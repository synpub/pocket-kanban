import { contains, isCommonDigest, isLong, isShort, isVaried, normalPassword } from './password-rules';

export type PasswordRule = 'length' | 'varied' | 'common' | 'nickname';
/** `waiting`: it is too early to say. */
export type RuleState = 'waiting' | 'met' | 'broken';
export type Strength = 'weak' | 'fair' | 'good' | 'strong';

export interface PasswordQuality {
  readonly rules: Readonly<Record<PasswordRule, RuleState>>;
  /** Null if nothing is written. */
  readonly strength: Strength | null;
}

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** About how many bits each character adds, for who tries the most likely ones first. */
const BITS = { letter: 4.7, letterInWord: 2.3, digit: 3.3, other: 5, following: 0.5 } as const;
const STRENGTHS = [[55, 'strong'], [42, 'good'], [30, 'fair'], [0, 'weak']] as const;

function bitsOf(char: string, before: string | undefined): number {
  // As in "aaa", "abc" or "321".
  if (before && Math.abs(char.codePointAt(0)! - before.codePointAt(0)!) <= 1) return BITS.following;
  if (/\p{Ll}/u.test(char)) return before && /\p{L}/u.test(before) ? BITS.letterInWord : BITS.letter;
  if (/\p{L}/u.test(char)) return BITS.letter;
  return /\d/.test(char) ? BITS.digit : BITS.other;
}

/** Only an idea, to be shown while it is written: the server has its rules, and does not look at this. */
function estimate(password: string): Strength {
  const chars = [...password];
  const bits = chars.reduce((sum, char, n) => sum + bitsOf(char, chars[n - 1]), 0);
  return STRENGTHS.find(([least]) => bits >= least)![1];
}

const stateOf = (early: boolean, good: boolean): RuleState => (early ? 'waiting' : good ? 'met' : 'broken');

export async function judgePassword(typed: string, nickname: string): Promise<PasswordQuality> {
  const password = normalPassword(typed);
  const short = isShort(password);
  const rules = {
    length: stateOf(short, !isLong(password)),
    varied: stateOf(short, isVaried(password)),
    common: stateOf(short, short || !isCommonDigest(await digest(password.toLowerCase()))),
    nickname: stateOf(password === '', nickname === '' || !contains(password, nickname)),
  };
  const isAccepted = Object.values(rules).every((state) => state === 'met');
  return { rules, strength: password === '' ? null : isAccepted ? estimate(password) : 'weak' };
}
