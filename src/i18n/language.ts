export const LANGUAGES = ['en', 'it', 'de', 'fr', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each in itself, to be found by who does not understand the one in use. */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: 'English', it: 'Italiano', de: 'Deutsch', fr: 'Français', es: 'Español' };

/** The one of a tag such as `it-CH`, or English if there is no translation. */
export const languageOf = (tag: string): Language => {
  const language = tag.toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.find((known) => known === language) ?? 'en';
};

/** For dates: with the country, if the user has told Chrome one for this language. */
export function localeFor(language: Language, tag: string): string {
  const [locale] = Intl.DateTimeFormat.supportedLocalesOf(/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(tag) ? tag : []);
  if (locale?.includes('-') && languageOf(locale) === language && locale.toLowerCase().startsWith(language)) return locale;
  return language === 'en' ? 'en-US' : language;
}
