// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { DOMParser, DOMSerializer, type Node, type Slice } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { markdown } from '../src/ui/markdown';
import { fromMarkdown } from '../src/ui/rich/parse';
import { closed, pastedText, pasteProps } from '../src/ui/rich/paste';
import { safeHtml, schema } from '../src/ui/rich/schema';
import { toMarkdown } from '../src/ui/rich/serialize';

const INLINE = new Set(['strong', 'em', 's', 'code', 'a', 'span']);

/**
 * What is shown: the text of each block with its formats, whatever the order of the elements that
 * give them. Without spaces: one is added where Markdown cannot end a format before a letter.
 */
function shown(text: string): string {
  const box = document.createElement('div');
  box.append(markdown(text));
  let out = '';
  let last = '';
  const visit = (node: ChildNode, formats: readonly string[]): void => {
    const { localName: tag = '' } = node as Element;
    if (tag === 'br') out += '\n';
    else if (!tag) {
      const now = [...new Set(formats)].sort().join();
      for (const word of node.textContent!.split(/(?<=\s)|(?=\s)/)) {
        if (word.trim() && now !== last) out += `{${last = now}}`;
        out += word;
      }
    } else if (INLINE.has(tag)) {
      const href = (node as Element).getAttribute('href');
      // A bare address is a link in any case.
      const own = tag === 'a' ? (/^\s*https?:/.test(node.textContent!) ? [] : [href!]) : tag === 'span' ? [] : [tag];
      for (const child of node.childNodes) visit(child, [...formats, ...own]);
    } else {
      last = '';
      // The space between items does not matter.
      const hidden = tag === 'p' && node.parentElement?.localName === 'li';
      if (!hidden) out += `\n<${tag}${(node as Element).getAttribute('start') ?? ''}>\n`;
      else out += '\n';
      for (const child of node.childNodes) visit(child, formats);
      last = '';
      out += hidden ? '\n' : `\n</${tag}>\n`;
    }
  };
  for (const child of box.childNodes) visit(child, []);
  return out.split('\n').map((line) => line.replace(/\s+/g, '')).filter(Boolean).join('\n').replace(/<p>\n<\/p>(\n|$)/g, '').trimEnd();
}
const again = (text: string): string => toMarkdown(fromMarkdown(text));
const n = schema.nodes;
const p = (...children: Node[]): Node => n.paragraph.create(null, children);
const t = (text: string, ...marks: (keyof typeof schema.marks)[]): Node => schema.text(text, marks.map((name) => schema.marks[name]!.create(name === 'link' ? { href: 'https://a.it/' } : null)));
const doc = (...children: Node[]): Node => n.doc.create(null, children);

describe('from Markdown to the editor and back', () => {
  it.each([
    'plain text', 'one\ntwo\n\nthree', '**a** *b* ~~c~~ `d`', '# Big\n\n###### Small', '- a\n- b\n  - c', '3. a\n4. b', '> a\n>\n> b', '```js\na < b\n\n  c\n```',
    'a\n\n___\n\nb', '| a | b |\n| :-- | --- |\n| c \\| d | **e** |', '[bank](https://a.it/ "title")', '![cat](https://a.it/cat.png)', 'See https://a.it/x_y_z?b=1#c.',
    'snake_case and 2 * 3 * 4, [x] AT&T <b>', '[a]()', '- a\n\n- b', 'one\ntwo\n-', '- * - a', '~~~ ~`x\na\n~~~', 'a\n\n1. b\n\n   - c\n\n     d',
  ])('keeps %j as it is', (text) => expect(again(text)).toBe(text));

  it.each([
    ['* a\n* b', '- a\n- b'], ['Title\n===', '# Title'], ['    code', '```\ncode\n```'], ['a  \nb', 'a\nb'], ['[](https://a.it/)', '[https://a.it/](https://a.it/)'],
    ['<https://a.it/>', 'https://a.it/'], ['<https://a.it/>x', '[https://a.it/](https://a.it/)x'],
    ['- a\n\n* b', '- a\n\n\n* b'],
  ])('writes %j as %j', (text, expected) => {
    expect(again(text)).toBe(expected);
    expect(shown(expected)).toBe(shown(text));
  });

  it('has nothing to save when there is nothing to read', () => {
    for (const empty of [doc(p()), doc(p(), p(t('  '))), doc(n.heading.create()), doc(n.bullet_list.create(null, n.list_item.create(null, p())))]) expect(toMarkdown(empty)).toBe('');
    expect(toMarkdown(doc(n.horizontal_rule.create()))).toBe('___');
  });

  it('never lets a format swallow what follows', () => {
    const text = toMarkdown(doc(p(t(' ~5 min', 'strike')), p(t('second'))));
    expect(fromMarkdown(text).textContent).toBe('~5 minsecond');
    expect(fromMarkdown(text).childCount).toBe(2);
  });

  it('keeps two formats on a part of a word', () => {
    const text = toMarkdown(doc(p(t('un'), t('done', 'strong', 'strike'), t('ness'))));
    expect(shown(text)).toBe('<p>\nun{s,strong}done{}ness\n</p>');
  });

  it('keeps the address of any link', () => {
    for (const address of ['https://a.it/my page.html', 'https://a.it/x>y', 'https://a.it/<b>', 'https://a.it/"q"', 'https://a.it/a(b)\\c']) {
      const link = schema.marks.link!.create({ href: address });
      const [found] = fromMarkdown(toMarkdown(doc(p(t('see '), schema.text('page', [link]))))).firstChild!.children.slice(-1);
      expect(decodeURI(found!.marks[0]!.attrs['href'])).toBe(address);
    }
  });

  it('keeps apart the blocks of a quote in a list', () => {
    const text = '- > a\n  >\n  > 1. \n  > 2. b';
    expect(fromMarkdown(again(text)).toJSON()).toEqual(fromMarkdown(text).toJSON());
  });

  it('keeps what is nested too deeply to be formatted', () => {
    expect(fromMarkdown(`${'>'.repeat(150)} deep`).textContent).toContain('deep');
  });

  it.each([
    '# Title\n\nsee [bank](https://a.it/ "title") and ![cat](https://a.it/c.png "Tom")\n\n###### end', '- a\n\n- b', '3. a\n\n4. b', '```js\na <\n  b\n```', '| a | b |\n| --- | :-: |\n| c | d |', '**a** *b* ~~c~~ `d`', '[a]()',
  ])('loses nothing of %j when it is cut and pasted', (text) => {
    const before = fromMarkdown(text);
    const box = document.createElement('div');
    box.append(DOMSerializer.fromSchema(schema).serializeFragment(before.content));
    box.innerHTML = safeHtml(box.innerHTML);
    expect(DOMParser.fromSchema(schema).parse(box).toJSON()).toEqual(before.toJSON());
  });

  const pasted = (text: string, slice: Slice): string => {
    const before = doc(p(t(text)));
    return toMarkdown(before.replace(1 + text.length, 1 + text.length, slice));
  };
  it('keeps the spaces around a piece of a line', () => {
    const inline = (text: string, plain = false): string => pastedText(text, plain).content.textBetween(0, pastedText(text, plain).content.size);
    expect(inline(' world')).toBe(' world');
    expect(inline(' ')).toBe(' ');
    expect(inline(' **a** ')).toBe(' a ');
    expect(inline(' **a** ', true)).toBe(' **a** ');
    expect(pastedText(' ', false).openStart).toBe(0);
    // From PDF files and word processors.
    for (const text of ['a\u2028b', 'a\u2029b']) for (const plain of [true, false]) expect(inline(text, plain)).toBe(text);
  });
  it('pastes text into the line, and blocks of their own kind outside', () => {
    expect(pasted('a', pastedText(' b\n\nc', false)).split('\n\n')).toHaveLength(2);
    for (const text of ['# b', '```\nb\n```', '|b|\n|-|', '- # b']) {
      const { content, openStart } = closed(pastedText(text, false), 'text');
      expect(openStart).toBe(content.firstChild!.type.name === 'bullet_list' ? 2 : 0);
    }
    const title = pastedText('# b', false);
    expect(closed(title, 'page').openStart).toBe(1);
    const props = pasteProps();
    props.transformPastedHTML('<pre data-pm-slice="1 1 []">a</pre>');
    const code = pastedText('```\nb\n```', false);
    expect(props.transformPasted(code).openStart).toBe(1);
    props.transformPastedHTML('<pre>a</pre>');
    expect(props.transformPasted(code).openStart).toBe(0);
    expect(pastedText('- b', false)).toMatchObject({ openStart: 3, openEnd: 3 });
  });

  it('writes addresses next to something else so that they are read as they were', () => {
    for (const text of ['[a](https://a.it/)https://a.it/x_y(<1)&amp;*', '~~https://a.it\\-~~', '[`*[a](https://a.it/)`*`\\[a](https://a.it/)', '<https://a.it&amp;>_*_', '*```*<https://a.it>https://a.it*', '!()http://x.io_!a@b.co_', '\\https://a.it---```*```*', '\\[```*```https://a.it/x_y*`', 'https://a.itè`-www.a.it*`*`', '||">\t<https://a.it/x_y(>[a](https://a.it/)']) {
      expect(shown(again(text))).toBe(shown(text));
    }
  });

  const special = ['*', '_', '~', '~~', '`', '```', '[', ']', '(', ')', '!', '<', '>', '&', '&amp;', '\\', '#', '-', '+', '=', '|', ':', '.', '1.', '1)', '---', '***', ' ', '  ', 'a', 'b c', 'è', '"', '€', 'https://a.it/x_y', 'https://a.it', 'www.a.it', 'javascript:', '\t'];
  const text = fc.array(fc.constantFrom(...special), { minLength: 1, maxLength: 7 }).map((list) => list.join(''));

  it('shows any text just as it was typed', async () => {
    const lines = fc.array(fc.array(text, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 });
    const wrap = fc.constantFrom<(blocks: Node[]) => Node>(
      (blocks) => doc(...blocks), (blocks) => doc(n.blockquote.create(null, blocks)),
      (blocks) => doc(n.bullet_list.create(null, blocks.map((block) => n.list_item.create(null, block)))),
      (blocks) => doc(n.ordered_list.create({ order: 9 }, blocks.map((block) => n.list_item.create(null, block)))),
    );
    await fc.assert(fc.property(lines, wrap, (paragraphs, make) => {
      const before = make(paragraphs.map((list) => p(...list.flatMap((line, at) => [...(at ? [n.hard_break.create()] : []), t(line)]))));
      const words = (node: Node): string[] => node.textBetween(0, node.content.size, '\n', '\n').split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
      expect(words(fromMarkdown(toMarkdown(before)))).toEqual(words(before));
    }), { numRuns: 3000 });
  });

  it('never changes how an existing text looks', async () => {
    const piece = fc.oneof(text, fc.constantFrom('\n', '\n\n', '\n- ', '\n  - ', '\n1. ', '\n3. ', '\n> ', '\n# ', '\n## ', '**', '*', '~~', '`', '[a](https://a.it/)', '![i](https://a.it/i)', '\n|a|b|\n|-|-|\n|c|d|\n', '\n```\n', '\n---\n', '\n    ', 'word', 'word'));
    await fc.assert(fc.property(fc.array(piece, { maxLength: 14 }).map((list) => list.join('')), (source) => {
      expect(shown(again(source))).toBe(shown(source));
    }), { numRuns: 5000 });
  });
});
