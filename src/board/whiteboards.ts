import { LOCALE } from '../i18n';
import { newId } from '../model/ids';
import { WHITEBOARD } from '../model/limits';
import type { Op } from '../model/schema';
import type { Background, BoardState, Card, Spot, Whiteboard } from '../model/types';
import type { Box } from './lines';

type Ops = readonly Op[];

/** How far a note goes with a key. */
const STEP = 20;
const GAP = 20;
/** Under the names of the areas along the top. */
const TOP = 60;

export const whiteboardsOf = (state: BoardState): readonly Whiteboard[] =>
  Object.values(state.whiteboards).toSorted((a, b) => a.name.localeCompare(b.name, LOCALE) || a.id.localeCompare(b.id));

export function addWhiteboard(name: string, background: Background): { readonly id: string; readonly ops: Ops } {
  const id = newId();
  return { id, ops: [{ t: 'whiteboard.add', id, name, background }] };
}

const within = (value: number, size: number): number => Math.min(Math.max(0, Math.round(value)), size - WHITEBOARD.note);

/** The closest place where a whole note fits. */
export const spotAt = (x: number, y: number): Spot => ({ x: within(x, WHITEBOARD.width), y: within(y, WHITEBOARD.height) });

const placedOn = (state: BoardState, whiteboard: string): readonly Card[] =>
  Object.values(state.cards).filter((card) => card.places[whiteboard] && !card.archived && !state.cols[card.col]!.archived);

/** The first place with nothing on it, by rows. If there is none, notes go one over the other. */
export function freeSpot(state: BoardState, whiteboard: string): Spot {
  const taken = placedOn(state, whiteboard).map((card) => card.places[whiteboard]!);
  const pace = WHITEBOARD.note + GAP;
  for (let y = TOP; y + WHITEBOARD.note <= WHITEBOARD.height; y += pace) {
    for (let x = GAP; x + WHITEBOARD.note <= WHITEBOARD.width; x += pace) {
      if (!taken.some((spot) => Math.abs(spot.x - x) < WHITEBOARD.note && Math.abs(spot.y - y) < WHITEBOARD.note)) return { x, y };
    }
  }
  return spotAt(GAP + (taken.length % 10) * GAP, GAP + (taken.length % 10) * GAP);
}

/** In pixels, one turn of a wheel that counts lines, or pages. */
const LINE = 40;
/** So that one notch of a mouse is a step, and a touchpad, which moves by a little at a time, is followed closely. */
const NOTCH = 25;

/** How many times larger a whiteboard gets when the wheel turns, or two fingers move on the touchpad: Chrome says both in the same way. */
export function wheelZoom(delta: number, inPixels: boolean): number {
  const pixels = inPixels ? delta : delta * LINE;
  return Math.exp(-Math.min(Math.max(pixels, -NOTCH), NOTCH) / 100);
}

/** Null puts it back in the dock. Nothing if it is already there, or if the whiteboard or the card is gone. */
export function placeNote(state: BoardState, id: string, whiteboard: string, at: Spot | null): Ops {
  const card = state.cards[id];
  if (!card || !state.whiteboards[whiteboard]) return [];
  const now = card.places[whiteboard] ?? null;
  return now?.x === at?.x && now?.y === at?.y ? [] : [{ t: 'card.place', id, whiteboard, at }];
}

/** One step from where it is. From the dock, only to the right: onto the whiteboard. */
export function nudgeNote(state: BoardState, id: string, whiteboard: string, dx: number, dy: number): Ops {
  const now = state.cards[id]?.places[whiteboard];
  if (now) return placeNote(state, id, whiteboard, spotAt(now.x + dx * STEP, now.y + dy * STEP));
  return dx > 0 ? placeNote(state, id, whiteboard, freeSpot(state, whiteboard)) : [];
}

/** The closest box in a direction: what is straight ahead is better than what is only near. What is more to the side than ahead is for another key. */
export function nextBox<T extends { readonly box: Box }>(from: Box, others: readonly T[], dx: number, dy: number): T | undefined {
  const center = ({ left, right, top, bottom }: Box): readonly [number, number] => [(left + right) / 2, (top + bottom) / 2];
  const [x, y] = center(from);
  let best: { readonly item: T; readonly far: number } | undefined;
  for (const item of others) {
    const [otherX, otherY] = center(item.box);
    const ahead = (otherX - x) * dx + (otherY - y) * dy;
    const aside = Math.abs((otherX - x) * dy) + Math.abs((otherY - y) * dx);
    if (ahead < 1 || aside > ahead) continue;
    const far = ahead + 2 * aside;
    if (!best || far < best.far) best = { item, far };
  }
  return best?.item;
}
