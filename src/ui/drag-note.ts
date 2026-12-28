import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { spotAt } from '../board/whiteboards';
import { WHITEBOARD } from '../model/limits';
import type { Spot } from '../model/types';
import { isReading } from './access';
import { el } from './dom';

interface Point { readonly clientX: number; readonly clientY: number }
/** Which point of the note is under the pointer, from 0 to 1: in the dock it has another size. */
interface Grip { readonly x: number; readonly y: number }

export function dragNote(box: HTMLElement, id: string): () => void {
  return draggable({
    element: box,
    canDrag: () => !isReading(),
    getInitialData: ({ input: { clientX, clientY } }) => {
      const { left, top, width, height } = box.getBoundingClientRect();
      const grip: Grip = { x: (clientX - left) / width, y: (clientY - top) / height };
      return { kind: 'note', id, grip };
    },
    onDragStart: () => box.classList.add('dragging'),
    onDrop: () => box.classList.remove('dragging'),
  });
}

interface NoteTargets {
  /** What scrolls, with the wall in it. */
  readonly scroller: HTMLElement;
  readonly wall: HTMLElement;
  readonly dock: HTMLElement;
  readonly onDrop: (id: string, at: Spot | null) => void;
}

/** Notes go anywhere on the wall, and back to the dock. While they are dragged, a frame shows where they would land. */
export function followNotes({ scroller, wall, dock, onDrop }: NoteTargets): () => void {
  const landing = el('div', { class: 'landing' });
  const spot = (grip: Grip, { clientX, clientY }: Point): Spot => {
    const { left, top, width } = wall.getBoundingClientRect();
    const scale = width / WHITEBOARD.width;
    return spotAt((clientX - left) / scale - grip.x * WHITEBOARD.note, (clientY - top) / scale - grip.y * WHITEBOARD.note);
  };
  const canDrop = ({ source }: { readonly source: { readonly data: Record<string, unknown> } }): boolean => source.data.kind === 'note';
  return combine(
    dropTargetForElements({
      element: scroller,
      canDrop,
      onDrag: ({ source, location }) => {
        const { x, y } = spot(source.data.grip as Grip, location.current.input);
        landing.style.setProperty('--x', String(x));
        landing.style.setProperty('--y', String(y));
        if (!landing.isConnected) wall.append(landing);
      },
      onDragLeave: () => landing.remove(),
      onDrop: ({ source, location }) => {
        landing.remove();
        onDrop(String(source.data.id), spot(source.data.grip as Grip, location.current.input));
      },
    }),
    dropTargetForElements({
      element: dock,
      canDrop,
      onDragEnter: () => dock.classList.add('over'),
      onDragLeave: () => dock.classList.remove('over'),
      onDrop: ({ source }) => {
        dock.classList.remove('over');
        onDrop(String(source.data.id), null);
      },
    }),
    () => landing.remove(),
  );
}
