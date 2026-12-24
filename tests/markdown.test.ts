// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { markdown } from '../src/ui/markdown';

function html(text: string): string {
  const box = document.createElement('div');
  box.append(markdown(text));
  return box.innerHTML;
}
const link = (href: string, text = href, title = '') => `<a href="${href}" target="_blank" rel="noopener noreferrer"${title ? ` title="${title}"` : ''}>${text}</a>`;

describe('markdown', () => {
  it.each([
    ['**a** *b* ~~c~~ `d`', '<p><strong>a</strong> <em>b</em> <s>c</s> <code>d</code></p>'],
    ['one\ntwo\n\nthree', '<p>one<br>two</p><p>three</p>'],
    ['# Big\n###### Small', '<h3 data-level="1">Big</h3><h6 data-level="6">Small</h6>'],
    ['- a\n- b\n  - c', '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>'],
    ['3. a\n4. b', '<ol start="3"><li>a</li><li>b</li></ol>'],
    ['1. a', '<ol><li>a</li></ol>'],
    ['> a', '<blockquote><p>a</p></blockquote>'],
    ['```js\na < b\n```', '<pre><code>a &lt; b\n</code></pre>'],
    ['a\n\n---', '<p>a</p><hr>'],
    ['|a|\n|:-:|\n|b|', '<div class="table" role="region" aria-label="Table" tabindex="0"><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table></div>'],
    ['2 * 3 * 4 \\*x\\* AT&amp;T', '<p>2 * 3 * 4 *x* AT&amp;T</p>'],
  ])('%j', (text, expected) => expect(html(text)).toBe(expected));
  it.each([
    ['See https://a.it/x?b=1#c.', `<p>See ${link('https://a.it/x?b=1#c')}.</p>`],
    ['(http://a.it/x_(y))', `<p>(${link('http://a.it/x_(y)')})</p>`],
    ['https://a.it/__init__.py', `<p>${link('https://a.it/__init__.py')}</p>`],
    ['<https://a.it/>', `<p>${link('https://a.it/')}</p>`],
    ['[bank](https://evil.it/)', `<p>${link('https://evil.it/', 'bank', 'https://evil.it/')}</p>`],
    ['[https://bank.it](https://evil.it/)', `<p>${link('https://evil.it/', 'https://bank.it', 'https://evil.it/')}</p>`],
    ['![cat](https://a.it/cat.png)', `<p>${link('https://a.it/cat.png', 'cat', 'https://a.it/cat.png')}</p>`],
    ['[a]()', '<p><span>a</span></p>'],
    ['[](https://a.it/)', `<p>${link('https://a.it/')}</p>`],
    ['[![build](https://a.it/i.png)](https://b.it/)', `<p>${link('https://b.it/', 'build', 'https://b.it/')}</p>`],
    ['[TODO]: https://a.it/', `<p>[TODO]: ${link('https://a.it/')}</p>`],
    ['![](https://a.it/cat.png)', `<p>${link('https://a.it/cat.png')}</p>`],
  ])('links in %j', (text, expected) => expect(html(text)).toBe(expected));
  it.each(['[x](javascript:alert(1))', '[x](data:text/html,x)', '![x](file:///etc)', '[x](//a.it)', '[x](/a)', '<javascript:alert(1)>', 'www.a.it a@a.it ftp://a.it mailto:a@a.it //a.it'])(
    'no link in %j', (text) => expect(html(text)).not.toMatch(/<(a|img)/));
  it('shows HTML as text', () => {
    expect(html('<img src=x onerror=alert(1)><b>hi</b>')).toBe('<p>&lt;img src=x onerror=alert(1)&gt;&lt;b&gt;hi&lt;/b&gt;</p>');
    expect(html('<script>\nalert(1)\n</script>')).not.toContain('<script');
  });
  it('makes only known elements and web links, whatever the text', async () => {
    const piece = fc.oneof(fc.string(), fc.constantFrom('https://', '[a](', ')', '![', '](', '<', '>', '\n', '\n\n', '- ', '1. ', '> ', '|', '|-|', '`', '```', '**', '_', '~~', '# ', 'javascript:', '    '));
    await fc.assert(fc.property(fc.array(piece, { maxLength: 40 }).map((list) => list.join('')), (text) => {
      const box = document.createElement('div');
      box.append(markdown(text));
      for (const element of box.querySelectorAll('*')) {
        expect(element.localName).toMatch(/^(p|h[3-6]|ul|ol|li|blockquote|pre|code|em|strong|s|a|br|hr|span|div|table|thead|tbody|tr|th|td)$/);
        expect(element.getAttributeNames().every((name) => ['href', 'target', 'rel', 'title', 'start', 'data-level', ...(element.localName === 'div' ? ['class', 'role', 'aria-label', 'tabindex'] : [])].includes(name))).toBe(true);
        if (element.localName === 'a') expect(new URL(element.getAttribute('href')!).protocol).toMatch(/^https?:$/);
      }
    }), { numRuns: 500 });
  });
  it('shows huge tables, and what it cannot format, as they were written', () => {
    const table = `|${'a|'.repeat(60)}\n|${'-|'.repeat(60)}\n${'|b\n'.repeat(60)}`;
    const box = document.createElement('div');
    box.append(markdown(table));
    expect(box.querySelectorAll('*').length).toBeLessThan(200);
    expect(box.textContent).toContain('|b');
    expect(html('>'.repeat(150) + ' deep')).toContain('deep');
  });
  it.each(['[', '![', '*a ', '**a', '> ', '`', '<', '|a', '- ', 'https://', '&', '~~a', '_a', '[a](', '[a]: b\n', '\\', '(https://a.it/'])('is quick on many %j', (piece) => {
    const start = performance.now();
    markdown(piece.repeat(Math.floor(10_000 / piece.length)));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
