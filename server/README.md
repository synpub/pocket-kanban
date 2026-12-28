# The server of Pocket Kanban

Work in progress (phase 2 of [the specification](../docs/SPEC.md)): it is not ready to be installed yet. [The guide](../docs/SERVER.md) is for who will install it.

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

## The command line

`cli/` is the program that installs and maintains the server.

| Folder | Content |
| --- | --- |
| `cli/commands/` | One file for each command. They know nothing about Cloudflare |
| `cli/cloud.ts`, `cli/cloudflare/` | What they need from who hosts the server, and how Cloudflare does it: with Wrangler to upload, and with its API for the rest |
| `cli/backup/` | [The file of the backup](../docs/BACKUP.md) |
| `cli/tests/` | `program.test.ts` tries everything as a person would, from the script on, with stand-ins for Cloudflare, GitHub and the site of Node, and the server in the local runtime. It needs Python 3. `linux.test.ts` does it in containers |
| `scripts/install.sh`, `scripts/make-release.mjs` | The script that installs the program, and how a release is made |

```sh
npm run release
```

makes in `dist/release` what is published for each version. To publish it, it must be signed: `RELEASE_KEY_FILE` says where the private key is, which is never in the repository, and `cli/release-key.txt` has the public one. The copy of Node is in `scripts/node.json`: check the new sums on the site of Node before changing it.

## New requests

A new request goes in one of the lists in `http/routes/`, and in the table of `tests/roles.test.ts`, which says who can make it: the tests fail if it is missing.
