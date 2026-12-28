/**
 * The pages of the extension. That of the local boards cannot connect to anything, and never opens the other one to
 * use it: it only goes there, leaving itself (F2-293).
 */
const withBoard = (board: string | undefined): string => (board ? `#${board}` : '');
const withCard = (card: string | undefined): string => (card ? `/${card}` : '');

export interface Target { readonly board: string; readonly card: string | null }
/** What an address is about. */
export function targetOf(hash: string): Target | null {
  const [board, card] = hash.replace(/^#/, '').split('/');
  return board ? { board, card: card || null } : null;
}

/** The list of the notices, in the address of a page of shared boards. No board has an ID without letters. */
export const NOTICES_HASH = '#/notices';

export const localAddress = (board?: string): string => `/board.html${withBoard(board)}`;
export const sharedAddress = (server: string, board?: string, card?: string): string => `/shared.html?${new URLSearchParams({ server })}${withBoard(board)}${withCard(card)}`;
/** The same, in the web app. */
export const webAddress = (board: string, card: string): string => `/${withBoard(board)}${withCard(card)}`;
/** Where a local board is copied to that server (F2-245). */
export const copyAddress = (server: string, board: string): string => `/shared.html?${new URLSearchParams({ server, copy: board })}`;
export const CONNECT_ADDRESS = '/shared.html?connect';
