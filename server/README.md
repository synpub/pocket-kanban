# The server of Pocket Kanban

Work in progress (phase 2 of [the specification](../docs/SPEC.md)): it is not ready to be installed yet.

| Folder | Content |
| --- | --- |
| `core/` | The rules: people, sessions, invitations, boards, rights. They know nothing about HTTP or Cloudflare |
| `http/` | The requests: who can make each one, what it contains, what it answers |
| `cloudflare/` | What connects them to Cloudflare Workers and Durable Objects |
| `tests/` | Most of them use the database of Node; `runtime*.test.ts` and `speed.test.ts` use Cloudflare's local runtime |

The rules that server and clients share (order, undo, protocol) are in [`src/sync/`](../src/sync), and `tests/convergence.test.ts` checks that everybody ends up with the same board, whatever happens on the way.

To try it on this computer, with no Cloudflare account:

```sh
echo "OPERATOR_KEY=$(openssl rand -hex 32)" > server/.dev.vars
npm run server
```

Then, in another terminal, this makes the token for the first admin:

```sh
curl -X POST -H "Authorization: Bearer $(cut -d= -f2 server/.dev.vars)" http://localhost:8787/api/operator/setup-token
```

A new request goes in one of the lists in `http/routes/`, and in the table of `tests/roles.test.ts`, which says who can make it: the tests fail if it is missing.
