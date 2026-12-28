/**
 * The pages of the extension. That of the local boards cannot connect to anything, and never opens the other one to
 * use it: it only goes there, leaving itself (F2-293).
 */
const withBoard = (board: string | undefined): string => (board ? `#${board}` : '');

export const localAddress = (board?: string): string => `/board.html${withBoard(board)}`;
export const sharedAddress = (server: string, board?: string): string => `/shared.html?${new URLSearchParams({ server })}${withBoard(board)}`;
/** Where a local board is copied to that server (F2-245). */
export const copyAddress = (server: string, board: string): string => `/shared.html?${new URLSearchParams({ server, copy: board })}`;
export const CONNECT_ADDRESS = '/shared.html?connect';
