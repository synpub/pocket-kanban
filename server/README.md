# The server of Pocket Kanban

How the server and its command line are made. To install one, read [the guide](../docs/SERVER.md). What it must do is in [the specification](../docs/SPEC.md), from section 6 on.

| Folder | Content |
| --- | --- |
| `core/` | The rules: people, sessions, invitations, boards, rights. They know nothing about HTTP or Cloudflare |
| `http/` | The requests: who can make each one, what it contains, what it answers |
| `cloudflare/` | What connects them to Cloudflare Workers and Durable Objects |
| `docker/` | What changes when the same server runs [in a container](../docs/DOCKER.md), on Cloudflare's open source runtime |
| `tests/` | Most of them use the database of Node; `runtime*.test.ts` and `speed.test.ts` use Cloudflare's local runtime |

The rules that server and clients share (order, undo, protocol) are in [`src/sync/`](../src/sync), and `tests/convergence.test.ts` checks that everybody ends up with the same board, whatever happens on the way.

To try it on this computer, with no Cloudflare account:

```sh
echo "OPERATOR_KEY=$(openssl rand -hex 32)" > server/.dev.vars
npm run server
```

Then, in another terminal, this makes the link for the first admin:

```sh
curl -sS -X POST -H "Authorization: Bearer $(cut -d= -f2 server/.dev.vars)" http://localhost:8787/api/operator/setup-token | sed 's|.*"token":"\([^"]*\)".*|http://localhost:8787/setup#\1|'
```

## The container

```sh
docker build -t pocket-kanban:dev .
```

The tests of the runtime can use it in place of Cloudflare's, and others move a backup from one to the other, after `npm run web-app`:

```sh
CONTAINER_IMAGE=pocket-kanban:dev npx vitest run --config server/vitest.config.ts tests/runtime
```

```sh
CONTAINER_IMAGE=pocket-kanban:dev npx vitest run --config cli/vitest.config.ts tests/container.test.ts
```

The runtime is the one in `package-lock.json`, which comes with Wrangler. It calls experimental the way it keeps the data on a disk: before publishing with a newer one, check that it opens a volume made with the version before. `.github/workflows/container.yml` publishes the image for each tag of a version. The first time, GitHub keeps its copy private: make it public by hand in the settings of the package, and check that it downloads without an account. The digest, which the workflow shows at the end, goes in the notes of the release.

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
RELEASE_KEY_FILE=<private key> npm run release
```

makes in `dist/release` what is published for each version, signed. `npm run release -- --unsigned` is only to try it. The keys are made once, with `node scripts/make-release-key.mjs <file>`: the public one is in `cli/release-key.txt`, the private one is never in the repository.

The copy of Node is in `scripts/node.json`: check the new sums on the site of Node before changing it. `pocket-kanban update` does not change the Node of who has already installed the CLI. When a version of Node corrects something serious, raise the one that the release asks for, in `scripts/make-release.mjs`: the CLI then asks to run the script again.

## New requests

A new request goes in one of the lists in `http/routes/`, and in the table of `tests/roles.test.ts`, which says who can make it: the tests fail if it is missing.
