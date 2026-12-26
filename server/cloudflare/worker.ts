import { guard } from '../http/guard';
import type { Env } from './env';

export { Hash } from './hash';
export { Org } from './org';

export default {
  async fetch(request, env): Promise<Response> {
    return guard(request) ?? env.ORG.get(env.ORG.idFromName('org')).fetch(request);
  },
} satisfies ExportedHandler<Env>;
