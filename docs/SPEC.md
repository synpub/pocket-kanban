# Pocket Kanban: specification

| | |
| --- | --- |
| Status | Phase 1: approved and done. Phase 2: approved on December 26, 2026 |
| Date | December 26, 2026 |
| Product | Chrome extension (Manifest V3); from phase 2, also a server with its web app and a CLI to install it |
| Phase 1 | Offline board, version 1.x |
| Phase 2 | Shared boards on a server of one's own, version 2.x |

**MUST**, **SHOULD** and **MAY** have the meaning given in RFC 2119. Requirements have an ID: `F1-` for phase 1, `F2-` for phase 2, `C-` for both.

## 1. Overview

Pocket Kanban is a Trello-style board that lives in Chrome. A board is either:

- **local**: stored only in the browser, with no account and no network;
- **shared** (phase 2): the same board, kept in sync between the people of an organization by a server that the organization installs for itself, for free.

The board always works on local data. Sharing adds a transport; it does not change the board, its data or its interface.

### 1.1 Goals

- A complete board that is useful on its own, with no sign-up.
- Shared boards with near-instant updates, on a server that belongs to whoever uses it. Synapsis Publishing runs none.
- A server that anyone can install with one command, on a free plan, and that can grow on a paid one.
- Shared boards that work in any modern browser; the extension adds to them, and is not required.

### 1.2 Non-goals

- Rights on single columns or cards: they are given for a whole board.
- End-to-end encryption of shared boards.
- Sign-in with Google, Microsoft or other accounts, and messages sent by the server by email.
- Boards shared between different organizations, and public boards.
- Due date reminders, automations, time tracking: an estimate (C-19) says how long a card should take, and nothing measures how long it took.
- Dates of beginning and end decided by hand: the forecast (5.14) calculates them.
- Import from Trello or other tools.
- Extensions for browsers other than Chrome.

### 1.3 Decisions taken

| # | Decision |
| --- | --- |
| D1 | Cards have assignees, due date, labels, named checklists, comments and attachments from the first version |
| D2 | On a server there are admins and users. For each board, a user has edit or read-only rights |
| D3 | Each person chooses, for each board, which changes they are told about |
| D4 | The board opens in a full tab; a popup creates cards from the current page |
| D5 | One server holds one organization, with any number of boards. An extension can be connected to several servers |
| D6 | People enter with an invitation link, and sign in with a nickname and a password. There is no email |
| D7 | The server is open source, runs on Cloudflare's free plan, and is installed with a script and a guided CLI |
| D8 | Work is split into two phases: offline board first, shared boards second |
| D9 | Shared boards open in the browser too; the extension is recommended, not required |

### 1.4 Terms

- **Operation (op)**: one change to a board, such as moving a card.
- **Batch**: one or more ops sent together.
- **State**: the board that results from applying ops in order.
- **Reducer**: the function that applies one op to a state.
- **Confirmed / pending**: an op already in the log of the server / one not there yet.
- **Org**: the organization that a server belongs to.
- **Admin / user**: the two roles of the people of an Org.
- **Web app**: the pages served by the server.
- **CLI**: the `pocket-kanban` command, which installs and maintains a server.

## 2. Architecture

```
 popup ──┐                         ┌── board tab (UI)
         ▼                         ▼
     ┌───────────── board service ─────────────┐
     │ validate op → append to log → reducer   │
     └──────┬───────────────────────────┬──────┘
            ▼                           ▼
        IndexedDB               sync engine (F2)
                                        ▼
                                SyncTransport (interface)
                                        ▼
                                server of the Org (F2)
                           same reducer → log → everyone else
```

- **C-1** Every change to a board MUST be an op. No code path may change the state directly. Phase 1 records ops exactly as phase 2 will send them.
- **C-2** The reducer MUST be pure and deterministic: `apply(state, op, context) → state`. It MUST NOT read the clock, random values or storage. `context` carries the author, the time and the position of the op and, from phase 2, whether it comes from the server itself.
- **C-3** The reducer MUST return a new state and never modify its input.
- **C-4** The sync engine MUST depend only on the `SyncTransport` interface, so that it can be tested without a server.
- **C-5** The reducer, the validation and the history MUST NOT depend on the browser: the extension, the web app and the server run the same code. The pages for local boards MUST NOT contain the sync engine.

### 2.1 Stack

Same as Bolt Reader: WXT, TypeScript, no UI framework, Vitest, Playwright.

| Need | Library | License | Phase |
| --- | --- | --- | --- |
| IndexedDB | `idb` | ISC | 1 |
| Drag and drop | `@atlaskit/pragmatic-drag-and-drop` | Apache-2.0 | 1 |
| Card order | `fractional-indexing` | CC0-1.0 | 1 |
| Validation | `valibot` | MIT | 1 |
| Export and import archives | `fflate` | MIT | 1 |
| Property-based tests | `fast-check` (development only) | MIT | 1 |
| Server | Cloudflare Workers and Durable Objects, with `wrangler` | MIT / Apache-2.0 | 2 |
| Requests to storages compatible with S3 | `aws4fetch` | MIT | 2 |
| Questions in the CLI | `@clack/prompts` | MIT | 2 |

The libraries of phase 2 are the ones expected: each is checked again when it is adopted.

## 3. Data model

### 3.1 Entities

IDs are random strings of 12 characters from `A–Z a–z 0–9` (16 for boards), generated by the client that creates the entity, or by the server for its users.

| Entity | Fields |
| --- | --- |
| **Board** | `id`, `name`, `color` (one of the 10 named colors, or none), `description` (F2), `forecast` (C-19) |
| **Column** | `id`, `name`, `pos`, `done` (cards here count as completed), `unplanned` (cards here are left out of the forecast), `archived` |
| **Card** | `id`, `col`, `pos`, `title`, `desc`, `due`, `estimate`, `labels[]`, `people[]`, `checklists[]`, `checks[]`, `comments[]`, `deletedComments[]`, `files[]`, `needs[]` (the cards it depends on), `places` (where it is on each whiteboard), `archived`, `createdAt`, `createdBy` |
| **Label** | `id`, `name`, `color` (one of 10 named colors) |
| **Person** | `id`, `name`, `nickname?` (only of the users of a server) |
| **Whiteboard** | `id`, `name`, `background` (`blank`, `business-model` or `value-proposition`) |
| **Checklist** | `id`, `name`, `pos` |
| **Checklist item** | `id`, `list`, `text`, `done`, `pos` |
| **Comment** | `id`, `text`, `mentions[]`, `author`, `at`, `editedAt` |
| **File** | `id`, `name`, `mime`, `size`, `sha` (SHA-256) |

- **C-10** `pos` is a fractional index: moving an item changes only that item. Items with equal `pos` are ordered by `id`. Before inserting between two items with equal `pos`, the client MUST give them distinct positions in the same batch. If a new position would exceed its limit, the client renumbers the whole list in the same batch.
- **C-11** `due` is a calendar date, `YYYY-MM-DD`, with no time and no time zone.
- **C-12** `desc` and comment text are Markdown (CommonMark, with tables, strikethrough and bare addresses as links; a line break is kept). They are stored as written, and formatted only when shown. HTML in them is shown as text. Only `http` and `https` addresses become links. Images become links too: loading them would tell their site who is reading. Tables of more than 1,000 cells are shown as written, and there are no link references.
- **C-13** On a shared board, a user of the server is a person whose ID is `u:` followed by 12 characters, a form that is invalid in the ops of clients: nobody can take the place of a user. Only the server adds them (`person.add`), the first time they have access to the board, and changes their name. Nobody else can create, rename, merge or remove them. People without an account can still be typed in by hand, as on local boards. Only these count toward the limit of 200 people.
- **C-14** Version 1.0.0 already accepts, without ever using them, some fields meant for the previous plan: `notify` in the board, `msg` in the files, and person IDs that begin with `tg:`. Phase 2 removes them, with a migration of the database and a new version of the export format. Boards exported by 1.0.0 can still be imported.
- **C-15** On a shared board, a card has at most 2 MB of data, attachments excluded: an op that would exceed it is invalid.

- **C-16** `people` is an ordered list: the first is the most responsible.
- **C-17** A card cannot depend on itself, neither directly nor through others: an op that would close a circle is invalid. Two people may each do one half of it at the same time: the second one to arrive is refused.
- **C-18** The background of a whiteboard is chosen when it is created, and no op can change it. All whiteboards have the same size, 1,600 by 1,000 units, and a note is 140 wide and high. A place is the top left corner of the note, in whole units. A card with no place on a whiteboard is in its dock.
- **C-19** `estimate` is how long a card should take, in minutes of work: a multiple of 15, from 15 to 2,400 (40 hours), or none. `forecast` in the board holds the rules for the estimates and the working time: `step`, from 15 to 120 in blocks of 15 (30 at the beginning); `max`, the longest estimate, a multiple of 15 from `step` to 2,400 (480, 8 hours); `estimate`, for the cards that have none, a multiple of 15 from 15 to `max` (120); `days`, the working days, at least one (from Monday to Friday); `from` and `to`, when work begins and ends, in steps of 30 minutes (9:00 and 17:00). The hours have no time zone: they are those of whoever looks. `step` and `max` decide what is offered, not what is valid: an estimate already given, or arriving from somebody who has not yet seen the change, stays as it is.

### 3.2 Limits

Limits are part of the protocol: an op that exceeds them is invalid. Lengths are in UTF-16 code units. Names, titles and texts cannot be blank, except for descriptions. Text with half a surrogate pair is invalid, because it would change in transit.

| Item | Limit |
| --- | --- |
| Board, column, label, checklist or person name | 80 |
| Card title | 200 |
| Card description | 10,000 |
| Comment | 4,000 |
| Checklist item text | 200 |
| File name | 120 |
| File type (MIME) | 100 |
| Position (`pos`), only `A–Z a–z 0–9` | 100 |
| File size | 20 MB |
| Per board: columns / labels / people / cards / whiteboards | 50 / 50 / 200 / 5,000 / 20 |
| Notes on each whiteboard, archived cards included | 500 |
| Per card: labels / assignees / checklists / comments / files / dependencies | 20 / 20 / 20 / 500 / 50 / 50 |
| Per checklist: items | 100 |
| Per comment: mentions | 20 |
| Per card: deleted comments that can come back | the last 500 |

Archived cards and columns count toward the limits.

### 3.3 Operations

An op is a JSON object whose `t` field is its type. Fields marked `?` are optional; in `.set` ops an absent field is left unchanged. An op with a field not listed here is invalid.

| Type | Fields |
| --- | --- |
| `board.set` | `name?`, `color?` (null for none), `description?` (F2), `forecast?` (all its fields together) |
| `col.add` | `id`, `name`, `pos`, `done?`, `unplanned?` |
| `col.set` | `id`, `name?`, `pos?`, `done?`, `unplanned?`. A column is never both: turning one on turns the other off, and an op that turns on both is invalid |
| `col.archive`, `col.restore`, `col.purge` | `id` |
| `card.add` | `id`, `col`, `pos`, `title`, `desc?`, `due?`, `estimate?` |
| `card.set` | `id`, `title?`, `desc?`, `due?`, `estimate?`, `color?` (`null` removes them), `mentions?` (whom `desc` mentions and did not before: only to tell them, it is not kept on the card) |
| `card.move` | `id`, `col`, `pos` |
| `card.archive`, `card.restore`, `card.purge` | `id` |
| `card.label` | `id`, `label`, `on` |
| `card.assign` | `id`, `person`, `on`, `at?` (the place among the assignees, from 0; without it, last). Nothing changes if they are already there |
| `card.order` | `id`, `person`, `at`. `missing` if the person is no longer on the card: changing the order never brings anybody back |
| `card.need` | `id`, `other`, `on` |
| `card.place` | `id`, `whiteboard`, `at` (`x` and `y`, or `null` for the dock) |
| `label.add` | `id`, `name`, `color` |
| `label.set` | `id`, `name?`, `color?` |
| `label.remove` | `id` |
| `person.add` | `id`, `name`, `nickname?` |
| `person.set` | `id`, `name`, `nickname?` |
| `person.merge` | `from`, `to` |
| `person.remove` | `id` |
| `person.erase` (F2, only from the server) | `id` (see F2-226) |
| `whiteboard.add` | `id`, `name`, `background` |
| `whiteboard.set` | `id`, `name` |
| `whiteboard.remove` | `id` (the cards stay) |
| `list.add` | `card`, `id`, `name`, `pos` |
| `list.set` | `card`, `id`, `name?`, `pos?` |
| `list.remove` | `card`, `id` (with its items) |
| `check.add` | `card`, `list`, `id`, `text`, `pos` |
| `check.set` | `card`, `id`, `list?`, `text?`, `done?`, `pos?` |
| `check.remove` | `card`, `id` |
| `comment.add` | `card`, `id`, `text`, `mentions?` |
| `comment.set` | `card`, `id`, `text`, `mentions?` |
| `comment.remove`, `comment.restore` | `card`, `id` |
| `file.add` | `card`, `id`, `name`, `mime`, `size`, `sha` |
| `file.remove` | `card`, `id` |

### 3.4 Reducer rules

- **C-20** Ops are applied one at a time, in order. For each field, the last op in order wins. Ops on different fields of the same card never overwrite each other.
- **C-21** An invalid op is skipped and the rest of its batch still applies. An op is invalid when it breaks the schema or a limit, refers to something that does not exist, or adds an ID already in use. Validity depends only on the op, its context and the state, so all clients agree. This rule is for ops received from others: when the user's own changes are saved, one invalid op refuses the whole batch, and the user is told.
- **C-22** Archiving hides an item and keeps its data. Archiving a column hides its cards with it; restoring it brings them back.
- **C-23** `purge` deletes for good and is valid only on an archived item. Purging a column purges the cards in it. Purged IDs are remembered, and cannot be used again.
- **C-24** Removing a label or a person removes it from every card. Removing a whiteboard removes the places that the cards had on it. Purging a card removes it from those that depended on it.
- **C-25** `person.merge` replaces `from` with `to` everywhere, in earlier and later ops alike. Renaming or removing `from` after the merge is invalid, so that it cannot affect `to`. `from` must be a person typed in by hand: a user of the server cannot be merged into anyone, or somebody could take over their comments.
- **C-26** `comment.set` is valid only when its author wrote the comment. Anyone may remove a comment, or restore it. The state keeps the comments removed from a card, so that `comment.restore` brings one back with its author and time: the op cannot carry them (C-27).
- **C-27** The author and the time of an op come from the context, never from the op itself.

## 4. Storage

- **C-30** Data is stored in IndexedDB, one database for the extension, with these stores:

| Store | Content |
| --- | --- |
| `boards` | Board list, last opened, sync status |
| `states` | Current state of each board |
| `ops` | Op log of each board |
| `blobs` | Attachment content, by SHA-256 (C-38) |
| `outbox` (F2) | Batches not confirmed yet |
| `servers` (F2, extension only) | Connected servers: ID, address, name of the Org, session |
| `sync` (F2) | For each shared board: its server, the last op received, the user's rights |

- **C-37** Texts not saved yet are kept in `localStorage`, which writes at once even while the page is closing. Each tab has its own; when a tab is closed, reloaded or crashes, another tab, or the next one, takes them over.
- **C-31** An op and the state it produces MUST be written in the same transaction.
- **C-32** Boards open in several tabs MUST stay aligned, through `BroadcastChannel`. A board is read, changed and written within one IndexedDB transaction, which Chrome serializes across tabs.
- **C-33** The log is kept whole. The exception is `purge`: what the log says about the purged items is erased, on this computer, and only the purge itself is left, without names. With each op, the client also saves what depends on the state it found: the ops that take it back, and the names of what it was about. On a local board they stay on the computer; on a shared one, the server computes them (F2-260).
- **C-38** The content of a file is kept while a card has the file, and for 30 days after it was last removed. After that, the history still names the file, but undoing its removal is refused. Purging a card or deleting a board erases its files at once, unless another card uses them.
- **C-34** The extension MUST request persistent storage, and tell the user when a write fails for lack of space. No change may be lost silently.
- **C-35** The database has a version number and forward migrations, each with a test.
- **C-36** The settings in 5.9 are stored in `localStorage`, which can be read at once: the page never appears with the wrong colors. Only what differs from the initial values is saved, and a value that cannot be read never loses the others. The last column used by the popup is in `chrome.storage.local`.

## 5. Phase 1: offline board

### 5.1 Boards

- **F1-1** The user can create, rename, duplicate, export and delete boards, and switch between them.
- **F1-2** A new board has three columns: To do, Doing, Done. Done has `done` set.
- **F1-3** Deleting a board requires typing its name, and suggests an export first.

### 5.2 Board tab

- **F1-10** Clicking **Open board** in the popup opens the last board used in a full tab. If that board is already open, its tab is brought to the front.
- **F1-11** Columns scroll horizontally, and each column scrolls vertically on its own.
- **F1-12** Cards and columns can be moved by dragging, and with the keyboard alone. Moves are announced to screen readers.
- **F1-13** A card in the board shows its title, labels, due date, assignees, the progress of all its checklists together, the number of comments and files, and how many of the cards it depends on are completed (F1-101). Overdue cards not in a `done` column are highlighted. A card can have a color, one of those of the labels: on the board it is only a stripe on its left side.
- **F1-14** Clicking a card opens its detail panel, in the middle of the window with the board dimmed behind it, where every field can be edited. Text is saved when the field loses focus or after 2 seconds without typing. Comments and new checklist items are added only when the user says so.
- **F1-15** The user can search text in titles and descriptions, and filter the cards, from a button in the board's bar. A card is shown when it matches at least one choice in every group used:
  - assignee: any of the people, or nobody;
  - due date: overdue (cards in a `done` column are not), due today, within 7 days from today, within 30 days from today (due today counts in both), none;
  - label: any of the labels, or none;
  - state: in a `done` column or not.

  Each choice is a pill with the sign it has on the cards (the color of a label, the initials of a person) or an icon, and with the number of cards it has, given what is chosen in the other groups. The bar shows how many filters are on. Above the board, a strip tells how many cards are shown and lists the filters that are on: each can be removed from there, or all of them together. Each column shows how many of its cards are shown. Filters are not part of the board: they belong to the tab, and survive a reload. Cards keep their number (F1-17), and can still be moved: a card goes next to the visible one it has just passed. When a new or moved card is hidden by the filters, a message says where it is. Every word searched must be found, whatever the order, the capitals and the accents. A card is never hidden while its title is being written.
- **F1-16** The archive lists archived cards and columns, with a search, **Restore** and **Delete forever**, which always asks first. A card whose column is in the archive too goes back to the first column on the board; if there is none, its own column comes back with it. Archiving a card or a column always asks for confirmation, from wherever it is done, and then shows an **Undo** message.
- **F1-17** Each card shows its place in its column, from 1 at the top (highest priority) to N at the bottom (lowest). The number is in a small rectangular badge. It is computed from the order and never stored, so it is always right after a move, in every tab. Archived cards are not counted.
- **F1-18** When a card moves, by dragging, from the keyboard, or because another tab moved it, an animation shows where it goes and how the others make room. It lasts under 300 ms, never delays the next action, and is replaced by a simple highlight for people who ask their system for reduced motion.

### 5.3 People, comments and attachments

- **F1-26** Descriptions and comments are written in a small visual editor, already formatted while typing, with buttons and shortcuts for bold, italic, strikethrough, code, heading, lists, quote, code block and link. The user never needs to know Markdown, but typing or pasting it works. Opening and saving a text MUST NOT lose anything in it, also what has no button, such as tables and images. A text opened and not changed is not saved again.
- **F1-24** A card has any number of checklists, each with its own name and items. Items can be moved within a checklist and from one to another. Removing an item or a checklist asks for confirmation, and can be undone from the message that follows.
- **F1-25** What is being typed in the title, the description, a comment or a checklist is kept until it is saved: it survives a reload, a failed save, and closing the card. If what it belongs to is deleted in another tab, or changed there while this one was closed, the text is shown until the user closes the message. A comment changed in another tab is never replaced without asking.
- **F1-20** Assignees are names typed by the user, kept in the board's people list. Their order is that of responsibility, and the user can change it, by dragging or with the keyboard. The first one comes first also on the board.
- **F1-21** Comments on a local board are by "You".
- **F1-22** Files are added by dropping, pasting or choosing them. PNG, JPEG, GIF and WebP images have a preview. Every other type, SVG and HTML included, can only be downloaded.
- **F1-23** Settings show how much space attachments use, for each board.

### 5.4 Quick capture popup

- **F1-30** Clicking the extension's icon, or pressing its shortcut, opens a popup with: title (filled with the page's title), link (the page's address), board and column (the last ones used).
- **F1-31** The link is saved in the card's description, and can be left out. Only `http` and `https` addresses are accepted. On pages with an address that is not `http` or `https`, the title and link are left empty.
- **F1-32** **Enter** saves the card and closes the popup. The card goes to the end of the column, and appears at once in a board already open. The shortcut is Ctrl+Shift+K (⌘⇧K on a Mac), and can be changed in Chrome.

### 5.5 Export and import

- **F1-40** Export produces a ZIP file with `board.json` and the attachments, each under its SHA-256. `board.json` has the format version, the full state, the whole history and what can still be undone and redone. The attachments include those removed less than 30 days ago (C-38), unless they would take the file over the limit in F1-42. Before exporting, the user is told that whoever gets the file can also read texts that were changed and comments that were deleted. What was deleted forever is not in it.
- **F1-41** Import always creates a new board, with a new ID. It never changes an existing one. History, undo and redo go on from where they were.
- **F1-42** Imported files are untrusted. The extension MUST validate schema and limits, check each attachment's SHA-256, reject paths outside the archive, and stop above 500 MB of content before extracting it. A failed import leaves nothing behind, and says why. A board over the same limit cannot be exported. An attachment whose content was already missing when the board was exported does not stop the import, but the user is told.

### 5.6 Permissions and privacy

- **F1-50** Permissions: `storage`, `unlimitedStorage`, `activeTab`. No host permissions.
- **F1-51** The content security policy MUST block every network connection, so that "nothing leaves your computer" is enforced by Chrome and not just promised. In phase 2 this remains true for the pages of the local boards (F2-293).
- **F1-52** Chrome 133 or later is required: earlier versions cannot move a card on the page without closing what is open in it, such as a title being edited while another tab moves cards.

### 5.7 Acceptance criteria

1. With the network off, every function of phase 1 works.
2. A board with 1,000 cards opens in under 1 second, and dragging stays smooth (no frame over 50 ms on the reference computer).
3. A board exported and imported has the same state, apart from the board ID.
4. Closing Chrome at any moment never loses a change shown as saved, nor leaves a board that cannot be opened.
5. A card created from the popup appears in an open board within 500 ms.
6. Every action can be done with the keyboard; automated accessibility checks report no serious issue.

### 5.8 History

Every change is already recorded as an op (C-1), and the ops of one action share a batch. History shows those batches.

- **F1-60** The user can read the history of a board, newest first: what was done, on which card or column, when and, on shared boards, by whom.
- **F1-61** Every action on a board can be undone and redone, one step at a time, with Ctrl+Z and Ctrl+Shift+Z (⌘ on a Mac) and with buttons.
- **F1-62** Undoing and redoing MUST add new ops that bring back the previous values. The log is never rewritten: other tabs, and in phase 2 other members, only ever see new ops.
- **F1-63** Undoing an action MUST NOT overwrite a later change by someone else to the same field: the user is told instead, and the next undo goes on to the action before it.
- **F1-64** A new action after some undos clears what could be redone.
- **F1-66** Undo and redo still work after closing and reopening the board, and in all its tabs. A message always says what was undone.
- **F1-67** What cannot be undone: creating the board, deleting it, and merging people, and **Delete forever**. Undo passes over what was about items deleted forever. Undoing the creation of a card or a column puts it in the archive, since other changes may have been made to it. A file that comes back goes to the end of the list, and a comment whose edit is undone still says that it was edited.
- **F1-68** A text saves itself while it is written (F1-25): the saves of the same text made one after the other, less than 5 minutes apart, are one action in the history and for undo.
- **F1-65** At the bottom of the card's detail, a timeline lists everything that happened to that card, newest first: creation, moves between columns, and every change to its fields, checklists, files and comments, each with its time and author. On a local board the author is "You". Changes to a text say that it changed, and show the two versions on request. It loads the older entries a few at a time.

### 5.9 Settings

A view of its own, opened from the board, for the main aspects of the extension. Changes apply at once, in every open tab.

- **F1-70** Appearance: theme (light, dark, or as the system) and color, one of the 10 named ones. Every combination MUST keep the contrast required by WCAG AA.
- **F1-75** Each board can have its own color, chosen from its menu, which takes the place of the general one while the board is open. It is part of the board: it can be undone, it is exported, and on shared boards all the members see it.
- **F1-76** Cards: comfortable or compact, narrow, normal or wide columns, and which parts a card shows on the board: number, labels, due date, estimate, people, and the counts of checklists, comments, files and dependencies. Opening a card always shows everything.
- **F1-77** Dates: as the language does, day first, month first or year first; and whether the week starts on Monday, on Sunday, or as the language does. The due date is chosen in a calendar of the extension, because Chrome's own follows neither. It can also be used with the keyboard alone.
- **F1-71** Defaults: the columns of a new board, from 1 to 10, which of them are for completed cards, and whether new cards go at the top or at the bottom, also from the popup.
- **F1-72** Behavior: whether to ask before archiving or removing something that can be undone, and whether to animate moves. What cannot be undone always asks. Without animations, a moved card is only highlighted, as in F1-18.
- **F1-73** Data: the space used by the attachments of each board (F1-23), telling apart those removed from the cards and kept for 30 days, export and import.
- **F1-74** A button brings everything back to the initial values. It never touches the boards.

### 5.10 Languages

- **F1-80** The interface is in English, Italian, German, French and Spanish. It starts with the language of Chrome, or English if it is not one of these, and can be changed in the settings. The change loads every open tab again, so that a page is never half in two languages: each tab MUST keep the texts being written in it, a tab with work in progress or an open question changes when that is done, and the settings stay open.
- **F1-81** Every text the user can read is translated: also the messages, the history, what screen readers say, the names of the columns of a new board, the popup, and what Chrome shows about the extension. What the user has written is never translated.
- **F1-82** Plurals, numbers and dates follow the rules of the language. A missing translation MUST fail the build.
- **F1-83** The server (phase 2) answers with codes, never with sentences: each client says them in the language of its user.

### 5.11 Help and publication

- **F1-90** Help opens from the page, with a button or with `?`. It explains how to use the extension by topic, lists the keyboard shortcuts, says that the boards have no other copy, and is in all the languages. It MUST NOT need the network; only its links to the questions and to the privacy policy do.
- **F1-91** The privacy policy and the store listing say what is handled even if it never leaves the computer, as the Chrome Web Store asks: what the user writes and attaches, and the title and address of the pages added as cards.
- **F1-92** The texts and the pictures of the store are in all the languages of the interface, and are made from the real one (`npm run store-images`).

### 5.12 Dependencies

- **F1-100** The detail of a card has a section, **Depends on**, with other cards of the same board. They are found by their title. Cards that would close a circle (C-17) are not offered. Each one shows its column and whether it is completed, and can be opened from there.
- **F1-101** The card shows N/M, in its detail and on the board: M is how many cards it depends on, and N how many of those are in a `done` column, archived or not. This only informs: nothing prevents a card with open dependencies from being moved to a `done` column.
- **F1-102** A button next to the filters shows, or hides, a line from each card to those it depends on, with an arrow at the end of the latter. The lines of completed dependencies look different, not only by color. They follow the cards when these move, scroll or are filtered. When a card is scrolled out of its column, its line goes to the edge of the column. The lines of the card selected, or under the pointer, stand out. The choice belongs to the tab, as the filters.
- **F1-103** A card opened from another one, as from its dependencies, shows two arrows to go back and forward through the cards already seen, as in a browser. Each says which card it leads to; those archived or deleted since are skipped. Closing the card ends the trail.

### 5.13 Whiteboards

- **F1-110** A board can have whiteboards, where its cards are square notes, with their title, that can be put anywhere. The view is chosen in the board's bar: the columns, or one of the whiteboards. It belongs to the tab, and survives a reload.
- **F1-111** The background is chosen when a whiteboard is created, and never changes: blank, Business Model Canvas or Value Proposition Canvas. These are vector drawings, with areas and labels in the language of whoever looks at them.
- **F1-112** The cards never put on a whiteboard are in its dock, a column on the left. They go from the dock to the whiteboard and back by dragging, or with the keyboard alone. Each whiteboard has its own places. New notes can be added from here, giving only their title: each one is a new card in the first column of the board, and waits in the dock.
- **F1-113** Archived cards are not shown; when they are restored, they are back where they were. The filters and the lines of the dependencies work as with the columns. Opening a note opens its card. A note has the color of its card or, if it has none, that of its first label, and a badge with the name of the column where the card is.
- **F1-114** Whiteboards can be renamed and deleted. Deleting one never touches the cards, and can be undone, with all its places. On shared boards, whiteboards and places are the same for everybody, and whoever has edit rights can change them.
- **F1-115** A whiteboard can be made larger and smaller, with its buttons, by pinching on the touchpad, or with the wheel while holding Ctrl or ⌘: then what is under the pointer stays there. It is only the whiteboard that changes size, not the page, so the buttons are always in sight. At the beginning it is as wide as the window allows.

### 5.14 Estimates and forecast

The forecast answers one question: if the work goes on in the order of the board, when is each card finished? It is drawn as a Gantt chart, but nobody decides its dates: they are calculated from the cards, and change with them.

- **F1-120** The detail of a card has an optional **estimate**, chosen among the multiples of the step of the board, up to its longest one, which is always offered: at the beginning, from 30 minutes to 8 hours, every 30 minutes. An estimate that the board would no longer offer is shown as it is, until somebody changes it; if it is over the longest one, the card says so. Next to it, a line says that longer work is better split into smaller cards, linked by their dependencies. The estimate can be shown on the board (F1-76), is in the history, can be undone, and is exported.
- **F1-121** The **Forecast** is one more view of the board, chosen in its bar like the whiteboards (F1-110). It shows the cards that are not archived and not in a `done` or `unplanned` column, as bars along the working time.
- **F1-130** **Columns not planned.** The menu of a column has, next to "Cards here are completed", "Cards here are not planned": it is for ideas, or for what is on hold. It is off at the beginning, and only one of the two can be on. The forecast says how many cards it leaves out for this reason.
- **F1-122** **Rows.** There is one group for each person, and a last one, "Not assigned", for the cards with nobody. Each card has a row of its own, and the groups can be closed: a closed one shows its bars together on one row. A card with several people is in the group of the first one, the most responsible (C-16), and its bar shows the others too. The groups go on in parallel; in each group, one card at a time.
- **F1-123** **Order.** In a group, the cards of the columns further to the right come first, because they are closer to the end; in the same column, those higher up. Due dates never change this order: they only show what will be late.
- **F1-124** **Dependencies.** A card begins only when those it depends on are finished, whoever they belong to. In the meantime its person goes on with the first card, in order, that can begin. Completed cards hold up nobody. One that is not in the forecast, because it is archived or in an `unplanned` column, does not either: nobody knows when it will be finished, so the bar says that it is missing.
- **F1-125** **Time.** The forecast begins now, or when work begins again, rounded up to the quarter of an hour. Each card takes its whole estimate, even if somebody is already working on it: when little is left, one lowers the estimate. Work left at the end of a day goes on in the next working day. A card without an estimate takes that of the board, and its bar is dashed.
- **F1-126** **Due dates.** A card with a due date has a red line in its row, at the end of the work of that day. If its bar ends later, the card is marked as late, not only by color, and says by how much. The view says at the top how many are late, and leads to them.
- **F1-127** The menu of the board leads to its rules for the estimates (step, longest one, and the one of the cards that have none) and to its working days and hours. If the step or the longest one changes, the estimate of the cards that have none goes to the nearest one offered, and the user sees it before saving. The estimates of the cards never change by themselves. These rules are part of the board: on shared boards they are the same for everybody, and whoever has edit rights can change them. There are no holidays and no hours of single people.
- **F1-128** Bars cannot be dragged: to change the forecast, one changes the cards. A click, or Enter, opens the card. The filters hide bars without changing the calculation, and the lines of the dependencies (F1-102) can be shown. The scale can be of hours, days or weeks, and a button leads back to today. Everything works with the keyboard alone, and a screen reader hears for each bar its card, person, beginning, end and delay.
- **F1-129** The calculation is a function with no side effects: the same board, at the same time, gives the same forecast to everybody in the same time zone. With 1,000 cards it takes less than 100 ms.

## 6. Phase 2: shared boards

Requirements start from F2-201: the numbers below belonged to the withdrawn plan based on Telegram (section 11).

### 6.1 The server

- **F2-201** A server holds one **Org**: its users, its boards and their attachments. It is installed by whoever wants it, on their own Cloudflare account. Synapsis Publishing runs no server and never receives any data.
- **F2-202** The server runs on Cloudflare Workers, with its data in Durable Objects backed by SQLite. It MUST work within the free plan, and MUST NOT need a payment card.
- **F2-203** Data is divided so that boards do not slow each other down:

| Object | How many | Content |
| --- | --- | --- |
| Org | 1 | Name, description, users, sessions, invitations, list of boards, access rights, notifications, space used |
| Board | 1 per board | State, log of the ops, open connections. The state is saved in blocks of many cards, not one row per card, and so is the history that is imported: rows read and written are limited each day |
| Files | 16, chosen by the SHA-256 of the file | Attachments kept in the database (6.8). One object may hold only 1 GB on the free plan |

- **F2-204** The server has a random ID and a pair of signing keys, created with it. Clients recognize a server by these, not by its address, which can change, for example when the Org starts using its own domain. The extension remembers the public key at the first connection, and accepts a new address for a known server only if it signs, with that key, a challenge together with the address used by the client: otherwise another server could pass the challenge on to the real one. Before that, it sends neither the session nor any change.
- **F2-205** The rules of the server (accounts, rights, order of the ops, attachments) MUST NOT depend on Cloudflare directly, but on interfaces for storage, connections, files and time. Another platform, such as Docker (F2-229), needs only its own version of these interfaces.
- **F2-206** The server also serves the web app: sign-up, sign-in, the shared boards and the administration of the Org. It is the same interface as the extension, in the same languages. It has a link to its own source code, as the license requires.

### 6.2 Installation and maintenance

- **F2-210** The server is installed from Linux or macOS with one command, `curl -fsSL <address of the script on GitHub> | sh`. The script MUST:
  - need neither `sudo` nor anything already installed, apart from `curl`, `tar` and a tool that computes SHA-256;
  - do nothing if it is received only in part;
  - install the CLI, and its own copy of Node, in a folder of the user, from fixed versions, each checked against a SHA-256 written in the script;
  - ask its questions on the terminal, since its input is the script itself;
  - stop with a clear message on systems it does not support.

  The guide also shows how to download the script, read it and then run it.
- **F2-211** `pocket-kanban install` guides the user through the whole installation, and says at each step what it is about to do:
  1. open Cloudflare's page to create an account, if there is none, and wait for it;
  2. sign in to Cloudflare in the browser, asking only for the rights it needs, and choose the account if there are several;
  3. choose the name of the server, which becomes part of its address, and register the free `workers.dev` name of the account if it has none;
  4. create the server, its database and its secrets, and upload the web app;
  5. check that the server answers;
  6. show the **setup link**, with the setup token after the `#`, for the first admin.
- **F2-212** An installation that stops halfway can be run again: it goes on from where it was, and never creates a second server by mistake.
- **F2-213** The setup token is random, of at least 128 bits, works once and expires after 24 hours. The server keeps only its hash. `pocket-kanban token` makes a new one, and shows the whole link. On a server that already has admins, a new token gives one of them a new password, or creates another admin: it is the way back in when the only admin is locked out. A new password given this way ends all the sessions of that person.
- **F2-214** `pocket-kanban update` installs a new version, after a backup. If the new version changes neither the protocol nor the way data is saved, and adds no class of Durable Objects (Cloudflare refuses to go back across one), `update --undo` goes back to the previous one and loses nothing. Otherwise the CLI says, before updating, that going back means restoring the backup, and losing what was done after it. An update MUST NOT delete or rename the classes that hold the data.
- **F2-219** The releases are signed. `update` checks the signature of what it downloads with a key contained in the CLI, and refuses anything else.
- **F2-215** `pocket-kanban backup` saves everything in one file on the computer: Org, users, rights, boards, history and attachments, with the ID and the keys of the server (F2-204) and what is needed to check the passwords. Neither sessions, invitations, links and the keys of the external storage, nor the list of the notifications are in it; what each person wants to be told about is. The file is readable only by the user who made it, and the CLI says that it must be kept safe.
- **F2-207** The backup MUST NOT depend on the platform: its format is documented, has a version number, and names nothing of Cloudflare. A backup made on one platform can be restored on any other.
- **F2-209** `restore` puts a backup on an empty server, also of another account: people sign in with the same password as before. It works in parts and can be resumed; if the daily limits of the free plan are not enough, it says how many days it will take, and the server opens to people only when it is complete. If the attachments do not fit in the database, it asks for an external storage first. System notifications have to be turned on again.
- **F2-208** Every restore gives the logs a new **generation**, a random value exchanged at each connection. A client that finds a different one discards its confirmed copy, downloads the state again, sends its pending changes, and tells the user that what was done after the date of the backup may be missing.
- **F2-216** `pocket-kanban status` shows version, address, users, boards, space used and whether an update exists. `storage` changes where the attachments are kept (6.8). `remove` deletes the server after asking to type its name, and suggests a backup first.
- **F2-229** (step 2.8) The same server also runs as a Docker container, for who has a computer that is always on, such as a NAS or a rented server. The image MUST:
  - be built from this repository, for `amd64` and `arm64`;
  - be published with each version on a public registry, where anybody can download it without an account: GitHub's, as `ghcr.io/synpub/pocket-kanban`. It is next to the code, needs no other account, and is free for public images. A copy on Docker Hub MAY follow, for who looks for it there;
  - have a tag for its version, never moved to another image, and `latest` for the last stable one. The notes of each release give its digest, so that whoever installs it can check that it is the same;
  - contain no secrets, name its license and the address of its source, and be checked for known vulnerabilities before it is published;
  - keep all its data in one volume, and not run as root;
  - speak the same protocol and pass the same tests as the server on Cloudflare: clients do not notice the difference;
  - be moved to and from Cloudflare with a backup (F2-207).

  The guide gives a Compose file ready to use, and explains installation, updates and backup. HTTPS is up to who installs it (F2-290): the guide explains how, with a reverse proxy or with a tunnel. The server proves who it is (F2-204) only for the address written in its settings, and never for the one that a request says: behind a proxy anybody could write another one. Cloudflare stays the recommended way, and the only one guided by the CLI from start to finish.
- **F2-286** `pocket-kanban connect` manages from a computer a server that was installed from another one (F2-217). `pocket-kanban domain` gives the server an address of the user's own, only if nothing else uses it. After an update, a change of domain or of storage, whatever had been chosen before stays as it is. The CLI writes on each server an ID made when it is installed, and before changing or deleting anything it checks that it is the same: what has only the same name is not touched.
- **F2-217** The CLI talks to the server with an **operator key**, created during the installation, kept on Cloudflare as a secret and on the computer in a file readable only by the user. If it is lost, or from another computer, signing in to Cloudflare again makes a new one, and the old one stops working.
- **F2-218** `status` says when a new version exists, and the extension says it to admins. The web app does not check: the request would tell GitHub the address of the server.

### 6.3 Org, users and rights

- **F2-220** The first admin opens the setup link, then enters first name, last name, nickname and password; then the name (at most 80 characters) and the description (at most 1,000) of the Org. Admins can change both later.
- **F2-221** There are two roles:

| | Admin | User |
| --- | --- | --- |
| Boards | All of them, with edit rights | Those given to them, each with **edit** or **read-only** rights |
| Create and delete boards, change their name, description and color | Yes | No |
| Invite and remove people, change roles and rights | Yes | No |
| Change the Org, see the space used | Yes | No |

- **F2-222** Boards have a name and a description of at most 1,000 characters. Deleting one asks to type its name, as in F1-3. The server refuses a `board.set` of name, color or description from anybody who is not an admin; the rules of the forecast can be changed by whoever can edit the board (F1-127). The name in the board is the one that counts; the list of the boards has a copy.
- **F2-223** With **read-only** rights, a person sees the board, its attachments and its history, and can use the filters. They cannot change, comment, undo or export. The interface does not offer what is not allowed, and the server MUST refuse it anyway.
- **F2-224** The server checks the rights at every request and for every batch. When they change, open connections follow at once: whoever loses a board sees it close, and its copy is deleted from their browser at the first contact with the server, as in F2-263.
- **F2-225** There is always at least one admin: the last one cannot leave, be removed or become a user.
- **F2-226** Removing a person ends their sessions and their access. If they were an admin, the invitations, the reset links and the connection codes they made stop working; the same happens when an admin becomes a user. What they did stays, with their name. The admin can also have the name replaced with "Former member" in every board, history included, with an op from the server (`person.erase`) that works like `purge`. The data contains only a dash instead of the name, and each interface shows it in its own language. The admin is told that names written inside texts, and backups already made, are not changed.
- **F2-227** Everyone can change their own first name, last name, nickname and password, see where they are signed in (browser and system), and end any of those sessions. A new password ends all the others, and any reset link still open, and forgets the other browsers already used (F2-237). Changing the nickname or the password, and leaving the Org, ask for the current password: a browser left open is not enough. Each person has at most 20 sessions: beyond these, the one used least recently ends (to the nearest hour).
- **F2-228** Limits: 200 users and 100 boards for each Org.

### 6.4 Invitations and sign-in

- **F2-230** To invite somebody, an admin enters first name, last name, role and, for a user, the boards with their rights. The result is a link, shown only once, that the admin sends by any means they like. The server sends nothing.
- **F2-231** The link contains a random secret of at least 128 bits, after the `#`, so that it reaches neither the logs of the server nor the previews made by chat apps. The server keeps only its hash.
- **F2-232** **Opening the link does not use it up.** It works once, when the person confirms, and expires after 7 days. Admins see the pending invitations, and can cancel them or make a new link.
- **F2-233** The page of the invitation shows the name and the description of the Org and the names of the boards the person will see. The person can correct their first and last name, chooses a nickname and a password, and enters the board at once.
- **F2-234** The nickname has 3 to 30 characters among `a–z 0–9 . _ -`, is unique in the Org, and is what the person signs in with. Capitals make no difference. In the profile, while another one is being written, the interface says whether it is the current one, taken or free; only who is signed in can ask the server, and at a limited pace. Whoever sees a board knows the nicknames of its people, to mention them (F2-281).
- **F2-235** The password has 10 to 128 characters, of any kind. The most common passwords, those with fewer than 4 different characters, and those that contain the nickname, are refused. While a new one is being written, the interface shows which of these rules it respects, and an idea of how strong it is; this happens in the browser, and nothing is sent. It is never stored or logged: the server keeps a salted hash, made with Argon2id and at least the cost recommended by OWASP at the time of release (19 MiB and 2 rounds in 2026).
- **F2-236** Without email there is no automatic recovery. An admin makes a **reset link**, with the same rules as an invitation, which expires after 24 hours. Using it ends all the sessions of that person, and the admin sees that it was used. Admins cannot see or choose the passwords of others.
- **F2-237** Repeated failed attempts slow down the next ones, for that nickname and for that network address. An account is never blocked for good: after 5 failures the wait doubles each time, up to 1 minute for a nickname; after 20, up to 5 minutes for an address. Failures are forgotten a day after the first. A browser from which that person has already signed in, recognized by a cookie of its own that gives no other right, has a separate count: so nobody can keep them out by failing on purpose with their nickname. The answer to a sign-in never tells whether the nickname exists; choosing a nickname, for who is invited or already in, does tell that it is taken. The hashes are computed in Durable Objects of their own: not in the Worker, where the free plan stops them after 10 ms, and not in the object of the Org, so that many attempts do not stop everybody else.
- **F2-238** A session lasts 30 days from the last use. In the browser it is a cookie that scripts cannot read, sent only to that server and only over HTTPS. Signing out deletes from the browser every copy of the boards of that server (F2-263).
- **F2-239** A browser has one session at a time, but may have several pages open. Each page tells the server whom it was opened for, and the server refuses its requests if somebody else has signed in meanwhile: what one person wrote is never sent with the name of another. The page of the person before closes by itself.

### 6.5 The extension and the servers

- **F2-240** The extension is recommended, not required. The web app does everything on the shared boards, apart from what needs the extension: local boards, cards from any page, several servers in one place, and opening a board without a connection. After signing up, a page explains this and helps to install it, from the Chrome Web Store, and to connect it. Everybody, admin or not, can come back to it from a button in the bar at the top and, on a narrow screen, from the menu of the person.
- **F2-241** To connect it, the web app shows a **connection code**, with the address of the server and a secret that works once and expires after 10 minutes. The user pastes it into the extension. Chrome asks for access to that address only, then the extension gets a session of its own, which the user can end from either side. The server records the origin of the extension, and accepts that session only from there.
- **F2-242** An extension can be connected to several servers. The menu of the boards groups them: local ones first, then those of each Org, with its name.
- **F2-243** Disconnecting a server ends the session, deletes its boards from the browser and gives back to Chrome the access to its address. If there are changes not sent yet, it asks first.
- **F2-244** The popup can add a card to any board, local or shared, that the user can edit. If there is no connection, the card waits in the outbox, and the popup says so.
- **F2-248** The extension has a service worker, which sends the outbox and checks the notifications when no shared board is open. A lock (Web Locks) makes sure that only one, the worker or a page, sends at any time.
- **F2-245** **Copying a local board to a server** is possible for its admins, from the menu of the board. The history and the attachments go with it, after telling that everyone with access will be able to read texts that were changed and comments that were deleted. The admin gives people their rights first, and can then match the people of the board to users (`person.merge`). What was done by "You" is rewritten as done by that admin, in the state and in the history. The times stay those of the local board: it is the only exception to F2-250. The server checks everything as for an import (F1-42). The copy is sent in parts, can be resumed, is seen by nobody until it is complete, and leaves nothing behind if it is abandoned.
  - Until it is complete it is not among the boards of the Org, and only the admin who began it can go on with it. If nothing arrives for a day, the server deletes it.
  - It goes on from where it was if the connection is lost, or if the page is closed. If the local board has changed since then, it begins again, because the history already sent may no longer be the right one.
  - The server accepts as authors only that admin and the people typed in by hand: a copy can never say that another user did something. The names typed in by hand are shown as not being accounts, wherever they are the author of something. Of the clock of the computer it believes only the past.
  - An attachment that has already been lost, or is damaged, stays lost in the copy. Those removed less than 30 days ago can still come back.
- **F2-246** Once the copy is complete, the extension asks whether to delete the local board or keep it. It is not deleted if it was changed after the copy began. Kept, it is a separate board, with no link to the shared one.
- **F2-247** Nothing about the local boards is ever sent to a server, except by F2-245.
- **F2-249** Admins can export a shared board to a file. When it is imported as a local board, its users become people typed in by hand, with new IDs. The comments already there keep the name of their author and cannot be edited, only deleted: nobody can prove who wrote them. The file already has these new people instead of the users, and only those that the board speaks of, with no ID of the server. Its history can be read, but not undone step by step: what is there was done by somebody else.

### 6.6 Synchronization

- **F2-250** **Order.** The server gives each op a number, its author and its time. This order is the same for everyone. The clocks of the clients are never used.
- **F2-251** The server applies each batch with the same reducer as the clients, and saves it before telling anyone. Invalid ops are skipped (C-21) and never reach the log: the sender is told which ones, and why.
- **F2-252** **What the user sees** is the confirmed state with the user's pending ops applied on top. When other changes arrive, pending ops are applied again over the new confirmed state. If a pending change no longer makes sense, the user is told, and a text is never lost (F1-25).
- **F2-253** **Sending.** Local ops take effect at once and go to the outbox, which survives a restart. They leave within 300 ms, together with those made in between.
- **F2-254** **Retries.** Each batch has a unique ID, and the server remembers it with the log: sending it again gives the same answer, and never applies it twice. It looks for the ID in an index of the log, so that this holds also after a restart, and however old the batch is.
- **F2-255** **Opening a board.** The client shows its own copy at once, then asks for what comes after the last op it knows. If too much is missing, it gets the whole state instead. The history is read a page at a time.
- **F2-256** **Gaps.** If the numbers it receives skip something, the client MUST fetch what is missing before applying what follows.
- **F2-257** **Connection.** There is one connection for each open board. With several tabs on the same board, one tab holds it for all. Idle connections MUST let the server sleep, so that they use none of its daily allowance.
- **F2-258** **Status.** The board always shows one of: up to date, sending (with the number of pending changes), offline, read-only, server not available (with the reason, such as the daily limit reached and when it ends).
- **F2-259** **Without a connection** the board can still be used in full. The web app keeps working only if it is already open; the extension also opens the boards it already has.
- **F2-260** **History and undo.** With each op, the server computes and saves what phase 1 saves on the computer (C-33): the ops that take it back, the names, what is only a consequence. It sends them with the history. Each person undoes and redoes their own actions, the last 50 of each board, from any of their browsers, and never those of others. A batch that undoes or redoes says which action it is about: the server checks F1-63 on the confirmed state, and refuses the whole batch if somebody has changed something since; the client does the same when it applies its pending batches again. The saves of the same text (F1-68) are joined by the server.
- **F2-261** Two people changing the same text at the same time: the last one wins, and the other version is in the history. While somebody is writing in a text, a change by others does not replace what is being written.
- **F2-262** Purging and the 30 days of the removed files (C-33, C-38) apply on the server and, from there, in every browser.
- **F2-263** **No unsent change is lost silently** (C-34), also when access ends:
  - session expired or ended from elsewhere: the board closes, and its copy, the pending changes and the drafts wait, hidden, for the same person to sign in again; anybody else who signs in there is asked whether to delete them;
  - rights reduced to read-only, or board taken away: the person sees which changes were not sent, can copy their texts, and only then they are deleted;
  - signing out or disconnecting with changes still pending: it asks first.
- **F2-264** A connection is opened with a ticket that works once, for 30 seconds, obtained with the session over HTTPS. The session is never in an address. A connection lasts a day at most, then the client opens another one: so it cannot outlive its session for long. Each person can have at most 20 open for each board.
- **F2-269** **A fair share.** One person, or a program with their session, MUST NOT use up the memory of the server or the daily limits of everybody. Each message has a maximum weight, which is enough to move every card of a full board; changes, new connections, pages of the history and new names have a price, and whoever goes too fast has to wait. Working normally, nobody reaches it.

### 6.7 Versions

- **F2-265** The extension updates by itself, the servers do not. The protocol has a version number, exchanged before anything else.
- **F2-266** The web app always has the version of its server. The extension MUST support the current version of the protocol and every one published in the previous 12 months, and at least the previous one.
- **F2-267** Any new op, field or change in the rules of the reducer needs a new version of the protocol. With an older server, the extension does not offer what that server does not know, and tells admins that an update exists.
- **F2-268** If the two have no version in common, the board is read-only on the last copy, and says which of them must be updated. Pending changes are kept.

### 6.8 Attachments

- **F2-270** Attachments go through the server, which checks the rights each time. There are no public links.
- **F2-271** At the beginning they are kept in the database of the server, up to **3 GB** in total, so that the rest of the 5 GB of the free plan is always left for the boards.
- **F2-272** `pocket-kanban storage` can move them to an external storage, during the installation or at any later time:

| Storage | Free | What the user has to do |
| --- | --- | --- |
| Cloudflare R2 | 10 GB | Activate R2 on Cloudflare, with a payment method. The CLI does the rest |
| Backblaze B2, or any other compatible with S3 | 10 GB on B2, with no card | Create an account and a key, and give it to the CLI |

- **F2-273** Moving them MUST NOT interrupt the work or lose files: each one is deleted from the old place only after it has been read back from the new one and its SHA-256 matches. The move can be interrupted and resumed, and can go back to the database if they fit.
- **F2-274** The external storage has a limit too, 10 GB unless the admin changes it, so that nobody pays without having chosen to. Before raising it, the CLI links the page with the current prices, and says that some storages also charge for downloads beyond a threshold.
- **F2-275** The administration page (2.3) shows the space used, by attachments and by each board. At 80% of a limit (attachments, one board, the whole server) it warns the admins and explains how to get more. When the attachments reach 100%, new files are refused, with the reason, and everything else goes on working. A board is full also when what is on it, without its history and its attachments, goes beyond 10 million characters: the server has to keep it in memory. When a board or the server is full, boards become read-only, and changes wait in the outbox, in order: only archiving and deleting forever are still possible. The 5 GB are shared with whatever else is in the same Cloudflare account.
- **F2-276** The same content is stored once for the whole Org. Its key is its SHA-256, checked when it is received and again by the client that downloads it (it is discarded if it does not match). Knowing the SHA-256 is not enough to read a file: `file.add` is valid only if that person has sent the content in the last 24 hours, or if the board has it already. A content that no board uses is deleted after a day. Its place is taken before it arrives, and each person can send 4 files at a time.
- **F2-278** The content is sent first, and the op after. The server refuses an op without its content. If a file added without a connection is then refused, it stays in the browser until the user saves it elsewhere or discards it.
- **F2-279** The objects of the files keep the list of the boards that need each content. It is deleted 24 hours after the last one stops needing it, after checking again. What was uploaded and never used is deleted in the same way.
- **F2-277** Attachments are not downloaded with the board, but when they are opened; the previews of the images, when the card is opened. The limits and the types with a preview are those of phase 1 (F1-22). The server sends a file only as a download, never as a page.

### 6.9 Notifications

- **F2-280** Each person decides, for each board, what to be told about. Nobody is told about what they did themselves, nor when something is undone or redone. Of one change to a card, each person is told only the most important thing: a mention first, then in the order of the table. When one change touches many cards, as an import does, there is one notice for each kind, about the first card, with how many others there are.

| Event | Default |
| --- | --- |
| A card is assigned to me | on |
| I am mentioned in a comment or in a description | on |
| A card moves from another column to a `done` column | on |
| A card is created | off |
| A comment is added | off |

- **F2-281** In a comment and in a description, `@` opens the list of the people who can see the board, with their name and their nickname: either can be typed to find them. What is written is the nickname, as in `@anna`; pointing at it shows the name. The whole name works too: if two people have the same one, both are told. A description saves itself while it is written: who is mentioned is told only when they were not in it before. The nicknames are kept on the board with the names, so everybody who sees a board knows those of its people. A mention with a nickname that has since changed is only text. Those who can no longer see the board are still known there with the nickname that they had, until somebody else on it takes the same one.
- **F2-282** Notifications are in a list, in the web app and in the extension, with the board, the card, the author and the time. Opening one opens the card. The list keeps the last 200 of the last 90 days. Opening a card, from anywhere, marks as read what is about it.
- **F2-283** The icon of the extension shows how many are unread, for all its servers together. With a board open it changes at once; otherwise, the extension asks each server every 5 minutes, while Chrome is open.
- **F2-284** **System notifications** are off until the user turns them on, in the web app or in the extension: only then the browser asks for the permission. They can be turned off for each server. Several events close together make one notification. It leads to the card, or to the list if there is more than one. Nothing is shown to who is looking at that server at that moment.
- **F2-285** The web app receives them also when it is closed, through the push service of the browser, whose maker sees that something has arrived but not its content: the message is empty, and the web app then asks its own server what is new. The server sends messages only to the services of the known browsers (Google, Mozilla, Microsoft, Apple), or anybody could make it call any address. The server sends them in small groups, since each request can make only 50 calls on the free plan. The extension uses the check of F2-283, with no push service.

### 6.10 Security and privacy

- **F2-290** Everything travels over HTTPS and secure WebSockets. The extension refuses any other address, except those of the computer itself (`localhost`, `127.0.0.1`), to try a server on it.
- **F2-291** What comes from a client is untrusted for the server, and what comes from a server is untrusted for the extension: both validate schema, limits and size. Nothing received reaches the page as HTML. The extension never runs code received from a server, and does not reveal to it which files it has for other boards: a file is always asked for, unless it was just added there.
- **F2-292** The server accepts changes only from its own web app and from connected extensions: it checks the origin of each request and connection, besides the session.
- **F2-293** **Local boards keep the promise of F1-51.** They stay in a page of their own, with a stricter security policy written in the page itself, so that Chrome still blocks every connection from it. The policy of the extension also forbids putting its pages in a frame (`frame-ancestors 'none'`): the shared page, inside the local one, would be a way out. Nor may the code of the local page open the shared page and use it: a test MUST check it. Shared boards open in another page, which can connect only to `https:` and `wss:` addresses, and to the computer itself. The pages of the local boards can ask the service worker only to look at what is waiting on a board that it already knows: the content is read from the outbox, and never comes with the request. The service worker contacts a server only if something waits there, to ask how many notifications are unread (F2-283), or if a page of the extension asks it for a shared board, as the popup does with one that is not here yet. The addresses of the servers cannot be known in advance, so there it is our code, with its tests, and not Chrome, that contacts only the connected servers. The documents MUST NOT promise more than this.
- **F2-294** New permissions of the extension: `alarms`, and, only when the user asks for what needs them, access to the address of each server and `notifications`. The update to 2.0 MUST NOT make Chrome disable the extension until the user accepts something.
- **F2-295** Shared boards are not encrypted end to end: whoever manages the server and its Cloudflare account can read everything, and so can Cloudflare. The page of the invitation, the help and the privacy policy MUST say so in plain words.
- **F2-296** The Org is responsible for the personal data on its server. The documents explain where the data is, how to export and delete it, and how to remove a person.
- **F2-297** Secrets (session keys, operator key, push keys, keys of the external storage) are only on Cloudflare, and never in the repository or in the logs. The backup contains only those listed in F2-215. The logs of the server contain no names, texts or links.
- **F2-298** No analytics, and no error reports to third parties.
- **F2-299** Before 2.0.0 is published, the server, the sign-in and the CLI have an independent security review, and the privacy policy, the store listing and its data disclosure are updated: from then on, the extension can send data to the servers the user connects.

### 6.11 Acceptance criteria

1. With two clients online, a change made on one appears on the other within 1 second in 95% of cases.
2. For any sequence of ops, delays, disconnections, repetitions and restarts of the server, all clients that have received the same ops have the same state as the server. Checked with property-based tests.
3. A client offline for a week, with 100 pending changes, realigns without losing or repeating any.
4. A person opens for the first time a board with 1,000 cards and 10,000 past changes in under 3 seconds.
5. No request of a user changes, or reads, a board they have no right to. Every request of the server has a test for each role.
6. A link opened 100 times by programs that make previews still works for the person invited, once.
7. Starting from a computer with nothing installed and from no Cloudflare account, a person who has never seen the project has a working server in under 15 minutes, on macOS and on Linux.
8. A server restored from a backup on another account has the same users, rights, boards, history and attachments.
9. A normal working day of 20 people uses less than half of each daily limit of the free plan.
10. With the network off, the local boards work exactly as in phase 1.
11. After a restore, or after losing access, no client shows changes that the server does not have as confirmed, and no pending change disappears without the user being told.

### 6.12 Presentation on GitHub

Whoever opens the repository should understand in a minute what Pocket Kanban does, and find out how to do everything else without installing it first.

- **F2-300** Every feature in the README has a picture or a video. Together they show at least:
  - local boards: cards and their details, drag and drop, dependencies, whiteboards, colors, filters, history with undo, estimates and forecast, archive, export, capture from any page, themes and languages;
  - shared boards: two people on the same board at once, mentions and notifications, roles and invitations, work without a connection;
  - the server: installation with one command, backup and restore, Docker.
- **F2-301** **Pictures** are made by a script from the real interface, as those of the store (F1-92), and made again when the interface changes.
- **F2-302** **Videos** are recorded by a script too: one of about a minute that presents the project, and short ones of a single feature each. They are understood without sound, with captions in the picture. The README shows them in a format that GitHub plays in the page, or a picture that leads to them.
- **F2-303** **Documentation** in `docs/`, with an index: first steps, a guide for each group of features with its pictures, shared boards for who is invited and for admins, questions and answers, and a page on the architecture for who wants to contribute. It does not repeat `SERVER.md`, `BACKUP.md` and this file, but leads to them.
- **F2-304** The README stays short: what it is, the video, the main features with a picture each, how to install, and links to the rest. The page of the repository has a description, its topics, and the picture that is seen when its address is shared.
- **F2-305** Names, boards and addresses in the pictures and videos are invented. Every picture has a text that describes it. Nothing is shown or promised that the published version does not do.
- **F2-306** Everything is in English. Large videos stay out of the history of the repository, so that downloading it stays quick. The documents load nothing from third parties.

## 7. Known limits

- **The free plan is not guaranteed.** Cloudflare can change it or end it. When a daily limit is reached, the server answers with errors until midnight UTC, with no charge; people go on working on their copy, and changes leave later. The free `workers.dev` address is meant for personal projects: the guide suggests the paid plan and a domain of its own to whoever depends on the server for work.
- **Trust.** Admins can read and delete everything, and people with edit rights can empty a board. Archive, history and backups reduce the damage; they do not prevent it. In the same way, whoever can edit a board can fill it, fill the space for the attachments, or use up with a program the changes that the free plan allows in a day: the server slows them down, and an admin can remove them. The extension of an admin can also create invitations and reset links: whoever takes the session of one from their computer can make for themself an access that outlives it.
- **Unwanted traffic.** Whoever knows the address of a server can send it requests until its daily limits run out. Nobody pays, and no data is exposed, but the server stops until the next day. The paid plan and a domain of its own, with Cloudflare's filters, reduce the risk.
- **Lost server.** Whoever deletes the server from Cloudflare deletes the data. Only a backup brings it back.
- **Concurrent edits to the same text** are not merged (F2-261).
- **Notifications in the extension** can arrive up to 5 minutes late when no board is open, and only while Chrome is running.
- **The CLI** does not run on Windows, except inside WSL. The boards work on any system.

## 8. Risks verified before phase 2

A throwaway prototype MUST answer these questions before the rest of phase 2 starts. The answers are in 8.1.

| # | Question | If the answer is no |
| --- | --- | --- |
| R1 | Can a password be checked at a safe cost, with Argon2id in WebAssembly, on the free plan? The documentation gives 10 ms of computing for each request, and 30 seconds for Durable Objects, but it is not clear that they apply to the free plan. The built-in PBKDF2 seems to stop at 100,000 rounds, against the 600,000 recommended | The browser does most of the work before sending, and the server adds a fast hash with a secret of its own, kept in the backup too. Length, common passwords and nickname are then checked only in the browser, and an unknown nickname gets a false but constant salt |
| R2 | On a new account without a payment card, can the CLI create the server, the database, the secrets and the address without other steps by hand? | Guide the user through the missing steps, or another platform |
| R3 | Can files of 20 MB be received, checked and sent back from the database? | Send them in parts, or a lower limit until an external storage is connected |
| R4 | Does a board with 5,000 cards and 50 open connections wake up within the limits of time and memory, and with how many rows read? | Change the size of the blocks, or lower the limits |
| R5 | How much of the daily limits does a working day of 20 people use? And restoring, or copying, a board with 10,000 past changes? | Send changes together, fewer checks for the notifications, bigger blocks |
| R6 | In the extension, does a stricter policy written in the page of the local boards really block every connection, while the other page connects to an address allowed by the user? | Block the connections of the local page in another way, or withdraw the promise before 2.0 and say so |
| R7 | Can `notifications` be asked for only when needed, and do push messages work from the server? | System notifications only while a board is open |
| R8 | Can a new version be installed and undone without losing data? Can a backup be restored on another account, with clients that realign? | Going back only by restoring a backup |

**Go/no-go:** R1, R2 and R4 decide whether phase 2 exists in this form. The others change details.

### 8.1 Results of the prototype

Tried on December 26, 2026, on an account with the free plan, then deleted.

| # | Answer | Measured |
| --- | --- | --- |
| R1 | **Yes**, in a Durable Object | Argon2id (19 MiB, 2 rounds) takes about 60 ms: 100 passwords out of 100. In the Worker, Cloudflare stops it after a few attempts. The built-in PBKDF2 refuses more than 100,000 rounds |
| R2 | **Yes**, on an account already in use | One command created server, databases, secret and address in 12 seconds. Still to be tried on a new account that has never had a card: before 2.4 |
| R3 | **Yes** | 20 MB in and out, identical, with 0.3 seconds of computing |
| R4 | **Yes** | 5,000 cards with 45 MB of text and 50 connections: 2,000 deliveries out of 2,000, 95% within 0.4 seconds; it wakes up in about half a second and reads 88 rows |
| R5 | **Yes**, by estimate | 2 to 3 rows written for each change. 20 people with 300 changes each would use less than a fifth of the daily rows written. Measured again in 2.6, below |
| R6 | **Yes**, with `frame-ancestors` | No direct request leaves the page of the local boards. The question that Chrome asks the user is still to be tried by hand: in 2.5 |
| R7 | **In part** | `notifications` can be optional, and the update to 2.0 adds no warning in Chrome. A push message shows its notification with the web app closed, and leads to the card: tried in 2.6 in Chromium, with a message delivered by the browser's own tools. Still to be tried by hand, with a real push service |
| R8 | **Yes** | Updated and undone with no loss, also of what was written in between. A backup restored on another server is identical. Cloudflare refuses to undo an update that adds a class |

**Decision:** go.

**R5 and criterion 9, measured in 2.6** in Cloudflare's local runtime, counting the rows of every query, with 20 people on one board:

| What | Rows read | Rows written |
| --- | --- | --- |
| A page opened | 160 | 1 |
| A change, or a comment | 45 | 5 |
| A card assigned to somebody | 65 | 10 |
| A card completed, which tells the 19 others | 170 | 64 |
| Asking what is unread, with nothing or with 200 notices | 6 to 450 | 0 |

A normal day is 100 changes for each person, 10 of which are comments, 10 are assignments and 5 complete a card: about 19,000 rows written, a fifth of the limit. With 300 changes each, in the same proportions but for 10 completed cards, it is just under half. Rows read and requests stay below a quarter of their limits in both. What costs most is telling everybody about the completed cards.

## 9. Testing

- **Unit:** reducer, validation, positions, protocol, rights, store migrations. Coverage of at least 80%, and 100% of op types.
- **Property-based:** convergence (6.11, criterion 2); no input, however malformed, makes the reducer or the parsers fail.
- **Integration:** the server in Cloudflare's local runtime, with its real database; the sync engine on a simulated network with delays, repetitions and gaps.
- **End-to-end:** Playwright on the built extension and on the web app served by a local server: several people, roles, invitations, offline. The same tests of the board run on local and shared boards.
- **CLI:** the script and the commands on macOS and on two Linux distributions, against a simulated Cloudflare; before each release, by hand on a real test account.

## 10. Delivery plan

| Step | Content | Done when |
| --- | --- | --- |
| **1.1** | Data model, reducer, storage | Unit and property tests pass |
| **1.2** | Board tab: columns, cards, drag and drop, keyboard | A board can be used from start to finish |
| **1.3** | Card detail: people, dates, labels, checklists, comments, files | D1 complete |
| **1.4** | Card numbers and move animation | F1-17 and F1-18 |
| **1.5** | History, with undo and redo of every action, and the timeline of each card | 5.8 complete |
| **1.6** | Popup, search, filters (F1-15), archive, export and import | Criteria in 5.7 met |
| **1.7** | Settings: appearance, defaults, behavior, data | 5.9 complete |
| **1.8** | Languages: English, Italian, German, French, Spanish | 5.10 complete |
| **1.9** | Help, privacy policy, store listing | **1.0.0 on the Chrome Web Store** |
| **2.0** | Prototype for the risks in section 8 | Go/no-go decided |
| **2.1** | Server: Org, users, invitations, sign-in, roles and rights | 6.3 and 6.4 complete, except for what needs the content of the boards (2.2); criteria 5 and 6 of 6.11 met |
| **2.2** | Synchronization, history and attachments, in the database of the server. What the rights change on open connections (F2-224) and on the boards of who is removed (F2-226) | 6.6 complete, except for what is on the screen (2.3); criteria 1 to 4 met |
| **2.3** | Web app: shared boards, invitations, profile, administration, space used and its warnings (F2-275) | An Org can work with the browser alone |
| **2.4** | Script and CLI: install, update, backup, restore, external storage. With an own domain, the CLI checks that Cloudflare sends every page to HTTPS (F2-290). The format of the backup does not depend on the platform (F2-207) | 6.2 complete, except for Docker (2.8); criteria 7 and 8 met |
| **2.5** | Extension: connected servers, cards from the popup, copy of a local board | 6.5 complete; criterion 10 met |
| **2.5b** | Order of the assignees, dependencies, whiteboards, color of the cards (added on December 28, 2026, before the protocol is published) | 5.12 and 5.13 complete, and F1-20 |
| **2.6** | Notifications: list, icon, system | 6.9 complete; criterion 9 met |
| **2.7** | Security review, change of license, guides, privacy policy, store listing | All of it is ready for 2.0.0 |
| **2.7b** | Estimates and forecast (added on December 29, 2026, before the protocol is published). Help, README, store listing and pictures updated | 5.14 complete, on local and shared boards. Then **2.0.0 on GitHub and on the Chrome Web Store** |
| **2.8** | After 2.0.0: the server as a Docker container, published on a public registry (F2-229) | The tests of the server pass on the container; a backup goes from Cloudflare to Docker and back with nothing missing; **the image can be downloaded without an account**, on `amd64` and `arm64`, and the guide alone is enough to install it |
| **2.9** | Presentation on GitHub: pictures, videos and documentation. It needs 2.0.0, not 2.8: what concerns Docker can be added later | 6.12 complete: every feature in the README has its picture or video, the scripts make them all again, and no link is broken |

## 11. Further decisions

Confirmed on December 24, 2026.

1. Due dates have no time, and there are no reminders.
2. Descriptions and comments are Markdown (changed on December 24, 2026; at first, plain text with links).
3. Attachments are at most 20 MB each.
4. Only its author can edit a comment; anyone can delete it (on shared boards, anyone with edit rights).
5. The interface is in English, Italian, German, French and Spanish (changed on December 24, 2026; at first, English only).
6. The license is PolyForm Noncommercial 1.0.0, as for Bolt Reader (until version 1.x; see 8).

Confirmed on December 26, 2026.

7. Shared boards no longer go through Telegram: a server of one's own is more robust. The previous plan is in the history of this file, up to version 1.0.0.
8. From version 2.0 the whole repository (extension, server, web app and CLI) is under the AGPL-3.0: companies can use it freely, and whoever offers a modified version over the network must publish it. Synapsis Publishing can still grant other licenses, so contributions from others need an agreement that allows it. The versions already published keep their license.
9. The platform is Cloudflare. Vercel's free plan is only for personal or non-commercial use, and its connections close after 5 minutes. Google Cloud needs a billing account. Supabase pauses after a week without use. Render deletes its free database after 30 days.
10. Attachments start in the database, and can move to a storage compatible with S3. Google Drive would need a Google project for each Org, and GitHub is not meant to store files.

Confirmed on December 28, 2026.

11. Docker is a second way to install the server, after 2.0.0. Cloudflare remains the first: no free hosting for containers was found that is always on, keeps the data and needs no payment card. Render's free plan stops after 15 minutes and loses its files; Oracle, Northflank and Cloudflare Containers need a card or a paid plan.

Confirmed on December 29, 2026.

12. The Docker image is published on a public registry, and step 2.8 is no longer optional.
13. A new step, 2.9, prepares pictures, videos and documentation that show on GitHub everything the project can do.
14. An estimate is normally at most 8 hours, in steps of 30 minutes: larger work is split into smaller cards, linked by their dependencies. Each board can change the step, in blocks of 15 minutes, and the longest estimate.
15. The view is called Forecast ("Previsione" in Italian), because its dates are calculated. The guides also call it a Gantt chart, so that whoever looks for one finds it.
16. In the forecast, a card takes the time of its first person only. Those with nobody are in a queue of their own. A card without an estimate counts as 2 hours, and work is from Monday to Friday, 8 hours a day: each board can change this.
17. The cards of a column can be left out of the forecast, with an option like the one of the completed cards: "Cards here are not planned". Due dates do not change the order, a card already begun counts in full, the hours are those of whoever looks, and each card has its own row.
18. The forecast is done before 2.0.0: later, a new field would need a new version of the protocol (F2-267).

## 12. References

- [Cloudflare Workers: limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Durable Objects: limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and [prices](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects: WebSockets and hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Cloudflare R2: prices](https://developers.cloudflare.com/r2/pricing/)
- [Backblaze B2: S3-compatible API](https://www.backblaze.com/docs/cloud-storage-s3-compatible-api)
- [OWASP: password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [Chrome: optional permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions)
- [Web Push](https://www.rfc-editor.org/rfc/rfc8030)
- [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html)
