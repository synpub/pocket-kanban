import { browser } from 'wxt/browser';
import { settings, type Settings } from '../settings/settings';
import { de } from './de';
import { en, type Words } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import { languageOf, localeFor, type Language } from './language';

export const DICTIONARIES: Readonly<Record<Language, Words>> = { en, it, de, fr, es };

/** As a plain web page there is no extension to ask. */
const TAG = browser?.i18n?.getUILanguage() ?? navigator.language;
export const CHROME_LANGUAGE = languageOf(TAG);

export const languageFor = ({ language }: Pick<Settings, 'language'>): Language => (language === 'chrome' ? CHROME_LANGUAGE : language);

/**
 * The language of this page, until it is loaded again: this is how it changes, so that a page is
 * never half in one language and half in another.
 */
export const LANGUAGE = languageFor(settings());
export const LOCALE = localeFor(LANGUAGE, TAG);

/** Every text of the interface. */
export const t: Words = DICTIONARIES[LANGUAGE];
