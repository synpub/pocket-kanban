// Writes server/core/common-passwords.ts from the list of zxcvbn-ts, made from the ten million passwords that
// Mark Burnett released to the public domain. Only those long enough to be accepted otherwise.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dictionary } from '@zxcvbn-ts/language-common';

const SHORTEST = 10;
const marks = dictionary['passwords-common']
  .filter((password) => [...password].length >= SHORTEST)
  .map((password) => createHash('sha256').update(password.toLowerCase()).digest('hex').slice(0, 8));
const lines = [...new Set(marks)].sort().join('').match(/.{1,128}/g);

writeFileSync(new URL('../server/core/common-passwords.ts', import.meta.url), `// Made by scripts/make-common-passwords.mjs: do not edit.
/** The beginning of the SHA-256 of each one, 8 characters: many of these passwords are insults, better not to have them here. */
export const COMMON_PASSWORDS =
${lines.map((line) => `  '${line}'`).join(' +\n')};
`);
console.log(`${marks.length} passwords`);
