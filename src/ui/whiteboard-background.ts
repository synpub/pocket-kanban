import { t } from '../i18n';
import { WHITEBOARD } from '../model/limits';
import type { Background } from '../model/types';
import { svg } from './svg';

type Area = Exclude<keyof typeof t.whiteboards.areas, 'valueMap' | 'profile'>;
const { width: W, height: H } = WHITEBOARD;

/** From the left: x, y, width, height. */
const BUSINESS_MODEL: readonly (readonly [Area, number, number, number, number])[] = [
  ['partners', 0, 0, 320, 720], ['activities', 320, 0, 320, 360], ['resources', 320, 360, 320, 360], ['value', 640, 0, 320, 720],
  ['relationships', 960, 0, 320, 360], ['channels', 960, 360, 320, 360], ['segments', 1280, 0, 320, 720],
  ['costs', 0, 720, 800, 280], ['revenues', 800, 720, 800, 280],
];

const label = (text: string, x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'start', kind = 'area-name'): SVGTextElement => {
  const element = svg('text', { x, y, class: kind, 'text-anchor': anchor });
  element.textContent = text;
  return element;
};

const businessModel = (): readonly SVGElement[] => BUSINESS_MODEL.flatMap(([area, x, y, width, height]) => [
  svg('rect', { x, y, width, height, class: 'area' }), label(t.whiteboards.areas[area], x + 16, y + 32),
]);

/** A square for what is offered, a circle for the customer. Each one in three. */
function valueProposition(): readonly SVGElement[] {
  const { areas } = t.whiteboards;
  const [left, top, side] = [30, 160, 740];
  const [x, y, r] = [1210, 530, 370];
  const slope = r * Math.SQRT1_2;
  const middle = left + side / 2;
  return [
    svg('rect', { x: left, y: top, width: side, height: side, class: 'area' }),
    svg('path', { class: 'edges', d: `M${left} ${top}L${middle} ${y}L${left} ${top + side}M${middle} ${y}H${left + side}` }),
    svg('circle', { cx: x, cy: y, r, class: 'area' }),
    svg('path', { class: 'edges', d: `M${x + slope} ${y - slope}L${x} ${y}L${x + slope} ${y + slope}M${x} ${y}H${x - r}` }),
    label(areas.valueMap, middle, top - 30, 'middle', 'area-name large'),
    label(areas.profile, x, y - r - 30, 'middle', 'area-name large'),
    label(areas.products, left + 16, y + 6),
    label(areas.gainCreators, left + side - 16, top + 34, 'end'),
    label(areas.painRelievers, left + side - 16, top + side - 20, 'end'),
    label(areas.gains, x - 70, y - r + 90, 'middle'),
    label(areas.pains, x - 70, y + r - 78, 'middle'),
    label(areas.jobs, x + r - 24, y + 6, 'end'),
  ];
}

const DRAWINGS: Readonly<Record<Background, () => readonly SVGElement[]>> = {
  'blank': () => [],
  'business-model': () => [...businessModel(), label(`${t.whiteboards.credit} · CC BY-SA 3.0`, W - 12, H - 12, 'end', 'credit')],
  'value-proposition': () => [...valueProposition(), label(t.whiteboards.credit, W - 12, H - 12, 'end', 'credit')],
};

/** What is behind the notes (F1-111): a drawing, sharp at any size, with its labels in the language of the page. */
export function backgroundOf(background: Background): SVGSVGElement {
  const drawing = svg('svg', { class: 'background', viewBox: `0 0 ${W} ${H}` }, ...DRAWINGS[background]());
  drawing.dataset.background = background;
  if (background === 'blank') drawing.setAttribute('aria-hidden', 'true');
  else {
    drawing.setAttribute('role', 'img');
    drawing.setAttribute('aria-label', t.whiteboards.backgrounds[background]);
  }
  return drawing;
}
