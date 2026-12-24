import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import type { CardItem } from './card-item';
import type { ColumnItem } from './column-item';
import type { BoardCommands } from './commands';
import { el } from './dom';

type Stop = () => void;
interface Point { readonly clientX: number; readonly clientY: number }

/** How many of these elements, sorted on the screen, have their middle before the pointer. */
function countBefore(elements: readonly Element[], isBefore: (box: DOMRect) => boolean): number {
  let [low, high] = [0, elements.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (isBefore(elements[middle]!.getBoundingClientRect())) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function dragCard(item: CardItem, id: string): Stop {
  return draggable({
    element: item.box,
    canDrag: () => !item.editing,
    getInitialData: () => ({ kind: 'card', id }),
    onDragStart: () => item.box.classList.add('dragging'),
    onDrop: () => item.box.classList.remove('dragging'),
  });
}

export function dragColumn(item: ColumnItem, id: string): Stop {
  return combine(
    draggable({
      element: item.element,
      dragHandle: item.header,
      canDrag: () => !item.editing,
      getInitialData: () => ({ kind: 'column', id }),
      onDragStart: () => item.element.classList.add('dragging'),
      onDrop: () => item.element.classList.remove('dragging'),
    }),
    dropTargetForElements({
      element: item.element,
      canDrop: ({ source }) => source.data.kind === 'card',
      getData: () => ({ col: id }),
    }),
  );
}

/** Follows whatever is being dragged: shows where it would land, and moves it there. */
export function followDrags(columns: HTMLElement, commands: BoardCommands): Stop {
  const line = el('div', { class: 'drop-line' });

  const cardTarget = (col: HTMLElement, id: string, { clientY }: Point): { list: Element; index: number; before: Element | undefined } => {
    const list = col.querySelector('.cards')!;
    const others = [...list.querySelectorAll('.card')].filter((card) => (card as HTMLElement).dataset.card !== id);
    const index = countBefore(others, (box) => box.top + box.height / 2 < clientY);
    return { list, index, before: others[index] };
  };
  const columnTarget = (id: string, { clientX }: Point): { index: number; before: Element | undefined } => {
    const others = [...columns.querySelectorAll<HTMLElement>('.column')].filter((col) => col.dataset.column !== id);
    const index = countBefore(others, (box) => box.left + box.width / 2 < clientX);
    return { index, before: others[index] };
  };
  const place = (parent: Element, style: { left: number; top: number; width: number; height: number }): void => {
    for (const [name, value] of Object.entries(style)) line.style.setProperty(name, `${value}px`);
    if (line.parentElement !== parent) parent.append(line);
  };

  return combine(
    dropTargetForElements({ element: columns, canDrop: ({ source }) => source.data.kind === 'column', getData: () => ({ board: true }) }),
    monitorForElements({
      onDrag: ({ source, location }) => {
        const target = location.current.dropTargets[0];
        const id = String(source.data.id);
        if (!target) return line.remove();
        if (source.data.kind === 'card') {
          const { list, before } = cardTarget(target.element as HTMLElement, id, location.current.input);
          const box = list.getBoundingClientRect();
          const last = [...list.children].filter((child) => child !== line).at(-1);
          const edge = before ? before.getBoundingClientRect().top - 5 : (last?.getBoundingClientRect().bottom ?? box.top) + 2;
          return place(list, { left: 8, top: edge - box.top + list.scrollTop, width: box.width - 16, height: 3 });
        }
        const { before } = columnTarget(id, location.current.input);
        const box = columns.getBoundingClientRect();
        const last = [...columns.querySelectorAll('.column')].at(-1);
        const edge = before ? before.getBoundingClientRect().left - 9 : (last?.getBoundingClientRect().right ?? box.left) + 6;
        return place(columns, { left: edge - box.left + columns.scrollLeft, top: 16, width: 3, height: box.height - 32 });
      },
      onDrop: ({ source, location }) => {
        line.remove();
        const target = location.current.dropTargets[0];
        const id = String(source.data.id);
        if (!target) return;
        if (source.data.kind === 'card') {
          const col = target.element as HTMLElement;
          commands.moveCard(id, col.dataset.column!, cardTarget(col, id, location.current.input).index);
        } else {
          commands.moveColumn(id, columnTarget(id, location.current.input).index);
        }
      },
    }),
  );
}
