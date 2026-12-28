/** Something that the person can understand, and maybe do something about: it is shown without the rest. */
export class Problem extends Error {
  constructor(message: string, readonly advice?: string) {
    super(message);
    this.name = 'Problem';
  }
}
