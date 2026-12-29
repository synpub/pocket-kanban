# Your own server, with Docker

The same server as [on Cloudflare](SERVER.md), on a computer of yours that is always on, such as a NAS or a rented server. People and boards do not notice the difference, and a [backup](#backup-and-restore) can go from one to the other.

**If you have to choose, choose Cloudflare:** one command installs it, it is free, and it already has HTTPS. With Docker, HTTPS, updates and backups are up to you.

## What you need

- [Docker](https://docs.docker.com/engine/install/) 28 or later, with Compose, on a computer with an Intel, AMD or ARM processor of 64 bits.
- An address of your own, such as `kanban.example.com`, **with HTTPS**. Without it the extension refuses to connect. See [HTTPS](#https).

## Install

1. In a new folder, download the Compose file:

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/synpub/pocket-kanban/main/compose.yaml
   ```

2. Next to it, write the settings, with your address in place of the example:

   ```sh
   (umask 077 && printf 'ADDRESS=https://kanban.example.com\nOPERATOR_KEY=%s\n' "$(openssl rand -hex 32)" > .env)
   ```

   **Keep `.env` safe:** whoever has the operator key can read every board.

3. Start it:

   ```sh
   docker compose up -d
   ```

4. Give it [HTTPS](#https).

5. Make the setup link, and open it to create your Org and become its first admin:

   ```sh
   (. ./.env && printf 'header = "Authorization: Bearer %s"\n' "$OPERATOR_KEY" | curl -sS -K - -X POST "$ADDRESS/api/operator/setup-token" | sed "s|.*\"token\":\"\([^\"]*\)\".*|$ADDRESS/setup#\1|")
   ```

   The link works once, within 24 hours. Give it to nobody: whoever has it can become an admin. The same command makes a new one, if an admin has forgotten the password.

## Settings

| In `.env` | |
| --- | --- |
| `ADDRESS` | The address that people open, with nothing after it. The server answers only for this one. If you change it, run `docker compose up -d` again |
| `OPERATOR_KEY` | At least 40 letters and digits |
| `PORT` | Where it listens on this computer: 8080 if missing |
| `IMAGE` | Another image, for example a precise version |

Attachments are in the volume with the rest, up to 3 GB in total. External storages work only on Cloudflare, for now.

To only try it on your computer, with no HTTPS, use `ADDRESS=http://localhost:8080`.

## HTTPS

The container speaks plain HTTP, and `compose.yaml` opens it only to the computer where it runs. Something in front of it has to receive HTTPS from the others.

**With a reverse proxy.** [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) gets the certificate by itself. This is all its configuration:

```
kanban.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

With another proxy, check that it:

- lets WebSockets through;
- writes `X-Forwarded-Proto`, and adds the address of the client at the end of `X-Forwarded-For`. The server uses the last address there to slow down who tries many passwords;
- accepts requests of at least 25 MB, for the attachments.

**With a tunnel**, if you cannot open a port: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) to `http://127.0.0.1:8080`, for example.

Do not open the port of the container to a network: what travels there is not encrypted, and anybody could write those headers.

## Backup and restore

With [the command line](SERVER.md#install). The script then asks to install a server on Cloudflare: stop it there with Ctrl+C, and run:

```sh
pocket-kanban connect https://kanban.example.com
```

It asks for the operator key. From then on, `backup`, `restore`, `status` and `token` work as [on Cloudflare](SERVER.md#commands), and with the same files: to move from one to the other, back up here and restore there, if the attachments are not more than 3 GB. A backup can only be restored on an empty server.

You can also copy the volume, but **only with the container stopped**: it is a database, and a copy made while it is working may not open.

## Updates

After a backup:

```sh
docker compose pull && docker compose up -d
```

The images are on [Docker Hub](https://hub.docker.com/r/synpub/pocket-kanban) and, the same, on GitHub, as `ghcr.io/synpub/pocket-kanban`.

`compose.yaml` follows the versions 2. To choose when to change, write a precise one in `.env`, such as `IMAGE=synpub/pocket-kanban:2.0.0`: the image of a version never changes. To go back after an update that changes how the data is saved, restore the backup on an empty server.

To be told about new versions, watch the [releases](https://github.com/synpub/pocket-kanban/releases).

## If something goes wrong

- **The container stops at once, or answers 503**: `docker compose logs` says which setting is wrong.
- **`not-secure`**: the proxy says that the browser has used `http`. Send everybody to `https`.
- **`wrong-origin`**: the address in the browser is not the one in `ADDRESS`.

## Remove it

This deletes the server **with all its boards**:

```sh
docker compose down --volumes
```

## What is in the image

The server, the web app and [workerd](https://github.com/cloudflare/workerd), Cloudflare's open source runtime. There is no shell, it does not run as root, it needs no writable disk besides `/data`, and it sends nothing to Synapsis Publishing nor to Cloudflare. It contacts only the push services of the browsers, for those who want system notifications.

The license is [AGPL-3.0](../LICENSE); those of the libraries are in `/app/THIRD-PARTY-NOTICES.txt`. To build it yourself:

```sh
docker build -t pocket-kanban .
```
