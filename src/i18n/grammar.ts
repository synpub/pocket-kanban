/** What the words of a language need to talk about names and numbers. */
export interface Grammar {
  /** A name chosen by the user, between the quotation marks of the language. */
  readonly quote: (name: string) => string;
  /** The same, or other words if the name is not known. */
  readonly quoteOr: (name: string | undefined, otherwise: string) => string;
  readonly number: (value: number) => string;
  /** The number, followed by what is counted. */
  readonly count: (value: number, one: string, other: string) => string;
  /** With a period at the end, unless there is one already, as after a short name of a month. */
  readonly stop: (text: string) => string;
}

export function grammarOf(language: string, open: string, close: string): Grammar {
  const rules = new Intl.PluralRules(language);
  const format = new Intl.NumberFormat(language);
  const quote = (name: string): string => `${open}${name}${close}`;
  return {
    quote,
    quoteOr: (name, otherwise) => (name === undefined ? otherwise : quote(name)),
    number: (value) => format.format(value),
    count: (value, one, other) => `${format.format(value)} ${rules.select(value) === 'one' ? one : other}`,
    stop: (text) => (text.endsWith('.') ? text : `${text}.`),
  };
}
