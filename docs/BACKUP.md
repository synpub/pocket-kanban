# The backup of a server

`pocket-kanban backup` saves a whole server in one file. This page describes what is in it, for whoever wants to read it with another program, or to write one. It says nothing about where the server runs: a backup made on one platform can be restored on any other.

**Keep it safe.** The file is not encrypted. It contains every board, what is needed to check the passwords, and the private key by which people's browsers recognize the server: whoever has it can pretend to be that server.

## The file

It is a `tar` archive (POSIX ustar, not compressed), so `tar -tf backup.tar` lists what is inside. The names are at most 100 characters. The entries are in this order:

| Entry | Content |
| --- | --- |
| `backup.json` | What this file is |
| `boards/<board>/log/000001.jsonl`, `000002.jsonl`… | The history of the board, a page at a time |
| `files/<sha256>` | The attachments of the board. Each content is there once, whatever the number of cards that have it |
| `boards/<board>/changes.jsonl` | What changed in the history while it was being saved. It can be empty |
| `boards/<board>/board.jsonl` | The board as it is, without its history |
| `org.json` | The Org: people, boards, rights |
| `index.json` | Size and SHA-256 of all the entries before it |

A file is with the first board that has it. If a board was deleted while the backup was being made, some of its entries may be there: a board that is not in `org.json` has to be ignored. All the texts are UTF-8. A `.jsonl` file has a JSON value on each line. Times are milliseconds since January 1, 1970, UTC.

A program that restores a backup must check the whole file against `index.json` first, and refuse it if something is missing, or is there and not listed.

### `backup.json`

```json
{ "app": "pocket-kanban-backup", "format": 1, "id": "…", "createdAt": 1798441200000, "version": "2.0.0" }
```

- `format`: the version of this format. It grows when something is saved in a different way. A program must refuse a number that it does not know, and still read the lower ones.
- `id`: random, from 20 to 60 letters, numbers, `-` and `_`. A restore that stopped halfway can only go on with the same backup.
- `version`: the version of the server that was saved.

### `org.json`

| Field | Content |
| --- | --- |
| `id`, `publicKey`, `privateKey` | The identity of the server: an Ed25519 pair, in SPKI and PKCS#8 form, as base64url |
| `name`, `description` | Of the Org |
| `users` | `id`, `firstName`, `lastName`, `nickname`, `password`, `role` (`admin` or `user`), `createdAt`, `removedAt`, `erased`. The password is its Argon2id hash in the usual `$argon2id$…` form. Who was removed has no nickname and no password |
| `boards` | `id`, `name`, `description`, `color`, `createdAt`, `createdBy` |
| `access` | Who can see what: `user`, `board`, `rights` (`edit` or `read`). Admins can see everything |
| `wishes` | Optional. What a person wants to be told about, on the boards where it is not the usual: `user`, `board`, `kinds` (any of `mentioned`, `assigned`, `done`, `commented`, `created`) |

Sessions, invitations, links, the keys of an external storage, the list of the notifications and the browsers that receive them are not in the backup.

### `board.jsonl`

- The first line is the head: `board`, the ID; `seq`, the number of the last change; `steps`, the numbers of the changes that each person can undo and redo; `files`, the attachments that are needed (`sha`, `size`, and `until`: when one that is no longer on a card will be deleted, or null). There can also be `lost`: the SHA-256 of the attachments that are on a card, but could no longer be read when the backup was made. The cards still name them.
- Then `{"rest": …}`, the board without its cards, and one or more `{"cards": …}`, each with some of them, by ID. Together they are the state described by [`src/model/types.ts`](../src/model/types.ts).

An attachment with an `until` may be missing from `files/`: it was deleted for good while the backup was being made.

### The history

Each line of a page is a **batch**: what somebody did at once. `first` is the number of its first change, and `entries` are its changes, one after the other, so that the next batch begins at `first` + the number of entries. The other fields are in [`src/sync/rows.ts`](../src/sync/rows.ts).

People can go on working while the backup is being made, so the history is read first, and the rest of the board after it. `changes.jsonl` has the batches that were added or written again in the meantime. A batch whose last number is already in a page takes the place of that one; the others go at the end. Only then do the history and the board belong together.

## Restoring

`pocket-kanban restore` sends the pieces to an empty server: for each board its attachments, its history and then the rest; at the end, the Org. Until then nobody can sign in. An interrupted restore goes on from where it was: an attachment and the rest of a board can be sent again, while for the history the server says which change it has arrived at, and only accepts the ones that follow. The server checks every piece, as it does with what comes from a browser.

The restored server has the same identity, so the browsers recognize it even at another address. Its history has a new **generation**: a client that had seen later changes than those in the backup notices it, and downloads the board again.
