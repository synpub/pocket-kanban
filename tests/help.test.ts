import { describe, expect, it as test } from 'vitest';
import { de } from '../src/i18n/de';
import { en } from '../src/i18n/en';
import { es } from '../src/i18n/es';
import { fr } from '../src/i18n/fr';
import { it } from '../src/i18n/it';

// The help names what is on the page: a new name there must change here too.
describe('the help', () => {
  test.each(Object.entries({ en, it, de, fr, es }))('uses the names of the page in %s', (_, words) => {
    const { cards, settings, forecast } = words.help.sections;
    expect(cards.text.join(' ')).toContain(words.detail.timeline);
    expect(settings.title).toBe(words.page.settings);
    expect(forecast.text[0]).toContain(words.estimates.title);
    expect(forecast.text[1]).toContain(words.forecast.name);
  });
});
