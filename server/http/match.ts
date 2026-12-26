import * as v from 'valibot';
import { IDS } from '../core/input';
import { Refused } from '../core/refused';
import type { Route } from './route';
import { ROUTES } from './routes';

const PATTERNS = ROUTES.map((route) => ({ route, pattern: new RegExp(`^${route.path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) }));

function decode(name: string, value: string): string {
  try {
    const decoded = decodeURIComponent(value);
    if (v.is(IDS[name as keyof typeof IDS], decoded)) return decoded;
  } catch { /* Not even text: as below. */ }
  throw new Refused('not-found');
}

export interface Match { readonly route: Route; readonly params: Readonly<Record<string, string>> }

export function match(method: string, path: string): Match {
  const here = PATTERNS.flatMap(({ route, pattern }) => {
    const found = pattern.exec(path);
    return found ? [{ route, values: found.groups ?? {} }] : [];
  });
  if (!here.length) throw new Refused('not-found');
  const wanted = here.find(({ route }) => route.method === method);
  if (!wanted) throw new Refused('wrong-method');
  return { route: wanted.route, params: Object.fromEntries(Object.entries(wanted.values).map(([name, value]) => [name, decode(name, value)])) };
}
