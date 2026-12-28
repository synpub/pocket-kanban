/** What a nickname is made of (F2-234). */
export const NICKNAME = /^[a-z0-9._-]{3,30}$/;

/** As the server keeps it: capitals make no difference. */
export const normalNickname = (typed: string): string => typed.trim().toLowerCase();
