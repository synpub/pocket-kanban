/** Where something is on the page, in pixels. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
interface Point { readonly x: number; readonly y: number }
type Direction = readonly [x: number, y: number];

/** A curve, and the arrow at its end, as SVG paths. */
export interface Line {
  readonly curve: string;
  readonly arrow: string;
}

const ARROW = { long: 9, wide: 5 } as const;
const BEND = 26;

const between = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);

/** The part that can be seen. What is out of `around` is on its edge, with no size. */
export const visibleBox = (box: Box, around: Box): Box => ({
  left: between(box.left, around.left, around.right), right: between(box.right, around.left, around.right),
  top: between(box.top, around.top, around.bottom), bottom: between(box.bottom, around.top, around.bottom),
});

const round = (value: number): number => Math.round(value * 10) / 10;
const at = ({ x, y }: Point): string => `${round(x)} ${round(y)}`;
const from = ({ x, y }: Point, [dx, dy]: Direction, far: number): Point => ({ x: x + dx * far, y: y + dy * far });

/** From a side of the first box to a side of the second. The directions are those in which it leaves them. */
function draw(start: Point, out: Direction, end: Point, back: Direction): Line {
  const tip = from(end, back, ARROW.long);
  const bend = Math.max(BEND, (Math.abs(tip.x - start.x) * Math.abs(out[0]) + Math.abs(tip.y - start.y) * Math.abs(out[1])) / 2);
  const side = [-back[1], back[0]] as const;
  return {
    curve: `M${at(start)}C${at(from(start, out, bend))} ${at(from(tip, back, bend))} ${at(tip)}`,
    arrow: `M${at(end)}L${at(from(tip, side, ARROW.wide))}L${at(from(tip, side, -ARROW.wide))}Z`,
  };
}

const middle = (low: number, high: number): number => (low + high) / 2;

/** From a card to one it depends on. In the same list it goes `around` those between them. */
export function lineBetween(a: Box, b: Box, around: boolean): Line {
  const [ax, ay, bx, by] = [middle(a.left, a.right), middle(a.top, a.bottom), middle(b.left, b.right), middle(b.top, b.bottom)];
  if (around) return draw({ x: a.right, y: ay }, [1, 0], { x: b.right, y: by }, [1, 0]);
  const across = Math.max(b.left - a.right, a.left - b.right);
  const down = Math.max(b.top - a.bottom, a.top - b.bottom);
  if (across >= down) {
    return bx >= ax ? draw({ x: a.right, y: ay }, [1, 0], { x: b.left, y: by }, [-1, 0]) : draw({ x: a.left, y: ay }, [-1, 0], { x: b.right, y: by }, [1, 0]);
  }
  return by >= ay ? draw({ x: ax, y: a.bottom }, [0, 1], { x: bx, y: b.top }, [0, -1]) : draw({ x: ax, y: a.top }, [0, -1], { x: bx, y: b.bottom }, [0, 1]);
}
