import type { Language } from '../language';
import { notices as de } from './de';
import { notices as en, type NoticeWords } from './en';
import { notices as es } from './es';
import { notices as fr } from './fr';
import { notices as it } from './it';

export type { NoticeWords } from './en';
export const NOTICE_WORDS: Readonly<Record<Language, NoticeWords>> = { en, it, de, fr, es };
