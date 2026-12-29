# Your own server

With a server, boards can be shared: everybody sees the same board, and the changes of the others as they happen. The server is yours: it runs on your own Cloudflare account, and Synapsis Publishing never receives anything.

On a computer of your own, it also runs [with Docker](DOCKER.md).

- [What you need](#what-you-need)
- [Install](#install)
- [Commands](#commands)
- [Backup and restore](#backup-and-restore)
- [Attachments](#attachments)
- [Your own address](#your-own-address)
- [Updates](#updates)
- [If something goes wrong](#if-something-goes-wrong)
- [What is where](#what-is-where)
- [Personal data](#personal-data)

## What you need

- A Mac with macOS 13.5 or later, or a computer with Linux (glibc 2.28 or later: Ubuntu, Debian, Fedora and most others, but not Alpine). On Windows, use the [Windows Subsystem for Linux](https://learn.microsoft.com/windows/wsl/install). It is only used to install and maintain the server: it does not have to stay on.
- An account on [Cloudflare](https://dash.cloudflare.com/sign-up). The free plan is enough, and needs no payment card. If you have none, the installation helps you to create it.

The free plan has [limits for each day](https://developers.cloudflare.com/durable-objects/platform/pricing/), which start again at midnight UTC. A team of some tens of people does not get near them. If you do, the server stops until the next day, and nothing is lost.

## Install

```sh
curl -fsSL https://github.com/synpub/pocket-kanban/releases/latest/download/install.sh | sh
```

If you prefer to read it first:

```sh
curl -fsSLO https://github.com/synpub/pocket-kanban/releases/latest/download/install.sh
```

```sh
less install.sh
```

```sh
sh install.sh
```

The script needs neither `sudo` nor anything else already installed. It downloads the program and its own copy of Node, checks both, and puts them in `~/.pocket-kanban`. Then it starts the installation of the server, which asks you to:

1. sign in to Cloudflare in your browser, and allow the program to manage your servers;
2. choose a name, which becomes part of the address: `https://<server>.<account>.workers.dev`.

After a few minutes it shows the address and the **setup token**. Open the address, and use the token to create your Org and become its first admin. From there you create the boards and invite the others: each one receives a link.

If something stops halfway, run `pocket-kanban install` again: it goes on from where it was.

On a computer with no browser, sign in with a code: the program does it by itself over SSH. You can also use [a token](https://dash.cloudflare.com/profile/api-tokens) made with the template "Edit Cloudflare Workers", in the variable `POCKET_KANBAN_CLOUDFLARE_TOKEN`.

## Commands

| Command | What it does |
| --- | --- |
| `pocket-kanban status` | Version, address, people, boards and space used, and whether there is a new version |
| `pocket-kanban token` | Makes a new setup token. It is the way back in for an admin who has forgotten the password |
| `pocket-kanban backup [file]` | Saves everything in one file |
| `pocket-kanban restore <file>` | Puts a backup on an empty server |
| `pocket-kanban update` | Installs the new version, after a backup. `--undo` goes back |
| `pocket-kanban storage` | Changes where the attachments are kept, and their limit |
| `pocket-kanban domain [address]` | Uses an address of your own |
| `pocket-kanban connect` | Manages from this computer a server installed from another one. With an address, one [in Docker](DOCKER.md#backup-and-restore) |
| `pocket-kanban remove` | Deletes the server, after asking for its name |

If you have several servers, add `--server <name>`.

## Backup and restore

`pocket-kanban backup` saves people, boards, history and attachments. Nobody has to stop working. If an attachment can no longer be read, for example because somebody has deleted it from the external storage, the program says which one, and asks whether to save all the rest. **Keep the file safe:** it is not encrypted, and whoever has it can read every board. Its format is [documented](BACKUP.md).

To restore it, on the same account or on another one:

```sh
pocket-kanban install
```

```sh
pocket-kanban restore <file> --server <name>
```

People sign in with the same password as before. Those who used system notifications have to turn them on again. A large backup can take more than one day, because of the limits of the free plan: the program says it before it begins, and each day the same command goes on from where it was.

## Attachments

At the beginning they are in the database of the server, up to 3 GB in total. For more, `pocket-kanban storage` moves them to:

- **Backblaze B2**, or another storage compatible with S3. The first 10 GB are free, with no payment card. Create an account, a **private** bucket, and an application key for that bucket only, that can read and write. The program asks for the endpoint, the bucket and the key.
- **Cloudflare R2**. The first 10 GB are free, but Cloudflare asks for a payment method. Activate R2 on its site: the program does the rest, in a new bucket.

Nobody has to stop working while they move, and they can come back. The limit stays at 10 GB unless you raise it, so that you do not pay without having chosen to. Look at the prices of [B2](https://www.backblaze.com/cloud-storage/pricing) and [R2](https://developers.cloudflare.com/r2/pricing/): some storages also charge for downloads beyond a threshold.

## Your own address

If one of your domains is on the same Cloudflare account, `pocket-kanban domain kanban.example.com` makes the server answer there too. It never takes an address that is already used for something else. The program also checks that whoever writes the address without `https` is sent to the secure one, and tells you what to turn on if not.

## Updates

`pocket-kanban update` updates the program and then the server, after a backup. It installs only what is signed by Synapsis Publishing. When a version changes how the data is saved, it says before starting that going back means restoring the backup.

## If something goes wrong

- **"The server does not recognize the key of this computer"**: another computer has connected to it. Run `pocket-kanban connect`.
- **"The server has reached a daily limit of the free plan"**: it starts again at the time shown. If a team of a few people reaches it, somebody may be using a program: the history of the boards says who has done what. If it happens often, Cloudflare has a [paid plan](https://developers.cloudflare.com/workers/platform/pricing/).
- **The new address does not open**: the first name of an account can take some minutes before it works everywhere.
- **An admin cannot sign in**: `pocket-kanban token` makes a token that gives them a new password.
- **"There is now something else called…"**: the program recognizes your server by an ID that it wrote there, and does not touch anything else, even with the same name. If it is a server that you have installed again from another computer, run `pocket-kanban connect`.
- For anything else, [open an issue](https://github.com/synpub/pocket-kanban/issues), without the addresses and the names you do not want to show.

## What is where

| Where | What |
| --- | --- |
| Your Cloudflare account | The server, its data and its secrets. Whoever manages the server and this account can read every board, and so can Cloudflare |
| `~/.pocket-kanban/servers` | For each server its address and the **operator key**, which can read everything. Only you can open these files |
| `~/.pocket-kanban/cloudflare` | The sign-in to Cloudflare. It is separate from the one of Wrangler, if you use it |
| `~/.pocket-kanban/versions`, `node` | The program, the version before, and its copy of Node |

To remove the program from the computer, and leave the server as it is: `rm -r ~/.pocket-kanban ~/.local/bin/pocket-kanban`.

## Personal data

The data on the server is under the responsibility of the organization that installed it, not of Synapsis Publishing, which cannot see it. In particular:

- **What there is.** For each person: name, nickname, a hash of the password, where they are signed in (browser and system) and when, what they did on the boards, and their notifications, the last 200 of about 90 days, with those they want and have read. The browsers from which they have signed in, for 180 days, and for the system notifications the address that the browser gives. The names of those invited, until 30 days after the invitation has expired. For each board: everything on it, with its history. After a failed sign-in, a code computed from its network address: it is deleted the first time that somebody signs in after a day.
- **Who can read it.** Admins read every board, and the others those they were given. Whoever manages the Cloudflare account can read everything, and so can Cloudflare. The page of each invitation says so before a person signs up.
- **Giving somebody a copy of their data.** An admin can export each board to a file, with its history, from the extension. A person sees their own profile and where they are signed in from "Your account".
- **Removing a person.** In "Administration…", under "People", an admin removes them: they can no longer sign in, and what they did stays, with their name. To take the name away too, choose to have it replaced with "Former member" on every board. Names written inside texts stay, and have to be corrected by hand.
- **Deleting a board** deletes it at once from the server, with its history. For 30 days Cloudflare keeps [what it needs to recover it](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api): Pocket Kanban has no command to do it. Its attachments are deleted within about a day, if no other board has them.
- **Backups** contain all of this. What is deleted from the server is still in the backups made before: delete the old ones too.
- **Deleting everything.** `pocket-kanban remove` deletes the server with all its data. The files in an external storage, and the backups on your computer, have to be deleted from there.

If you work with personal data of others, such as customers, check with who follows privacy in your organization whether you need an agreement with [Cloudflare](https://www.cloudflare.com/cloudflare-customer-dpa/).
