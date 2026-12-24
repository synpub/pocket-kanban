export type BoardEvent =
  | { readonly type: 'changed'; readonly board: string; readonly seq: number }
  | { readonly type: 'deleted'; readonly board: string };

/** One per page: a channel does not hear its own messages, so a page never hears about its own changes. */
let channel: BroadcastChannel | undefined;
const open = (): BroadcastChannel => (channel ??= new BroadcastChannel('pocket-kanban'));

export const announce = (event: BoardEvent): void => open().postMessage(event);

/** Tells about boards changed by other pages of the extension. Gives back the function to stop. */
export function watchBoards(onEvent: (event: BoardEvent) => void): () => void {
  const listener = ({ data }: MessageEvent<BoardEvent>): void => onEvent(data);
  const source = open();
  source.addEventListener('message', listener);
  return () => source.removeEventListener('message', listener);
}
