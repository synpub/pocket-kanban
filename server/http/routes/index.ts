import type { Route } from '../route';
import { ACCOUNT } from './account';
import { CONTENT } from './content';
import { COPIES } from './copies';
import { LINKS } from './links';
import { ORG } from './org';

export const ROUTES: readonly Route[] = [...ACCOUNT, ...LINKS, ...ORG, ...CONTENT, ...COPIES];
