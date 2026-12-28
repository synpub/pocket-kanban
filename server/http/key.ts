import { Refused } from '../core/refused';
import { sameSecret } from '../core/secrets';

/** Of the operator, who installed the server (F2-217). */
export function checkKey(request: Request, operatorKey: string | null): void {
  const key = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!operatorKey || !key || !sameSecret(key, operatorKey)) throw new Refused('signed-out');
}
