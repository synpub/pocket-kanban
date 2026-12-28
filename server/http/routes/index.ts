import type { Route } from '../route';
import { ACCOUNT } from './account';
import { CONTENT } from './content';
import { COPIES } from './copies';
import { LINKS } from './links';
import { NOTICES } from './notices';
import { ORG } from './org';

export const ROUTES: readonly Route[] = [...ACCOUNT, ...LINKS, ...ORG, ...CONTENT, ...COPIES, ...NOTICES];
