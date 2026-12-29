import server from '../cloudflare/worker';
import type { Env } from '../cloudflare/env';
import { Refused } from '../core/refused';
import { refusal } from '../http/answer';
import { fromProxy, settingsProblem } from './proxy';

export * from '../cloudflare/worker';

interface Settings extends Env { readonly ADDRESS?: string }

/** The same server as on Cloudflare, on its open source runtime: what changes is only who is in front of it (F2-229). */
export default {
  async fetch(request, env): Promise<Response> {
    const problem = settingsProblem(env.ADDRESS, env.OPERATOR_KEY);
    if (problem) {
      console.error('[Pocket Kanban]', problem);
      return new Response('The settings of this server are not complete: its log says what is missing.\n', { status: 503 });
    }
    const seen = fromProxy(request, env.ADDRESS!);
    return seen ? server.fetch(seen as typeof request, env) : refusal(new Refused('not-secure'));
  },
} satisfies ExportedHandler<Settings>;
