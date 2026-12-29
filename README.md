# Pocket Kanban

A kanban board that lives in Chrome. Your boards stay on your computer, with no account, and work offline. When you want to work with others, share boards through a server of your own, free of charge.

**[Get it from the Chrome Web Store](https://chromewebstore.google.com/detail/pocket-kanban/pdgopdcljohpnhobognbaabbbpfmloaj)**, for Chrome and the browsers based on it, such as Edge and Brave.

![A board with four columns of cards](store/en/1-board.png)

## What it does

- **Boards**: as many as you like, each with its columns and, if you want, its color. Drag cards and columns, or move them with the keyboard. The number on a card is its priority in the column.
- **Cards**: a color, due date, colored labels, people in order of responsibility, formatted description, several checklists, attachments up to 20 MB each, comments, and a timeline of everything that happened to the card.
- **Dependencies**: a card can depend on others. It shows how many of them are completed, and a button draws the lines between them.
- **Whiteboards**: the same cards as notes, to put wherever you like, on a blank background, on a Business Model Canvas or on a Value Proposition Canvas.
- **Estimates and forecast**: say how long a card should take, and see when each one would be done, person by person, as in a Gantt chart. It follows priorities, dependencies and working hours, and shows what would be late.
- **Undo**: what you do on a board can be undone and redone, even after closing Chrome, and the history shows it all. Only deleting forever is forever.
- **Filters**: overdue, due soon, by label, by person, completed or not, and by text.
- **Together**: with [a server of your own](#shared-boards), everybody sees the changes of the others as they happen. Mention somebody with `@`, and they are told.
- **From any page**: the icon in the toolbar, or `Ctrl+Shift+K` (`⌘⇧K` on a Mac), adds a card with the title and address of the page you are on.
- **Your way**: light and dark theme, ten colors, compact cards, date formats, and the columns of new boards.
- **Five languages**: English, Italian, German, French and Spanish.

The **Help** button, or `?`, explains how it works, with the list of the keyboard shortcuts.

## Shared boards

Shared boards are on a server that belongs to your organization. It runs on a free [Cloudflare](https://www.cloudflare.com) account, with no payment card, and one command installs it from a Mac or from Linux:

```sh
curl -fsSL https://github.com/synpub/pocket-kanban/releases/latest/download/install.sh | sh
```

You invite the others with a link. They need only a browser; with the extension they can also use boards of several servers, work without a connection, and add cards from any page. [The guide](docs/SERVER.md) explains the installation, backups, updates and what is needed for larger attachments. If you have a computer that is always on, the server also runs [with Docker](docs/DOCKER.md).

They are not end-to-end encrypted: whoever manages the server can read them, and so can Cloudflare, if it runs there. Synapsis Publishing receives nothing.

## Keep a copy

The boards that you do not share are only in your browser, so removing the extension deletes them. Export those that matter from the menu of the board: you get a ZIP file with cards, attachments and history, which can be imported again on any computer.

## Data and permissions

The pages of the boards on your computer cannot send anything: their content security policy makes Chrome block their requests to the network. Shared boards talk only to the server that you connect. See the [privacy policy](PRIVACY.md).

- `storage` and `unlimitedStorage`: keep the boards and their attachments, without Chrome clearing them to make room
- `alarms`: send later what you did on a shared board without a connection, and ask every 5 minutes how many notifications you have. Without a connected server, nothing is ever scheduled
- Access to the address of a server: only when you connect one, and only to that address. Chrome asks you then
- `notifications`: only if you turn on the system notifications of a server. Chrome asks you then
- `activeTab`: read the title and address of the tab in front, only when you click the icon or use its shortcut

## Install from source

You need Chrome 133 or later, and Node 22.13 or later.

```bash
npm install
```

```bash
npm run build
```

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `dist/chrome-mv3`. After a new build, press the reload button on the card of the extension.

## Development

| Command | What it does |
| --- | --- |
| `npm run web` | Opens the board as a plain web page, at `http://localhost:5199`. Add `?demo=100` for a board with 100 cards |
| `npm run dev` | Rebuilds the extension at every change |
| `npm test` | Runs the unit tests |
| `npm run e2e` | Tries the web page, the extension and the shared boards in Chromium. The first time, run `npx playwright install chromium` |
| `npm run zip` | Makes the package for the Chrome Web Store |
| `npm run icons`, `npm run store-images` | Draw the icons, and take the pictures for the store. They need Node 22.18 or later |

| Folder | Content |
| --- | --- |
| `docs/` | The specification, the guide to the server and the format of its backups |
| `server/`, `web-app/`, `cli/` | Shared boards: [how they are made](server/README.md) |
| `entrypoints/` | The board and the popup |
| `src/model/`, `src/reducer/` | What a board is, and how each operation changes it |
| `src/board/` | What the user can do, turned into operations |
| `src/history/` | Undo, redo and the words of the history |
| `src/storage/` | Boards and attachments in IndexedDB |
| `src/transfer/` | Export and import |
| `src/capture/` | Cards from the page in front |
| `src/settings/`, `src/i18n/` | Preferences and languages |
| `src/ui/` | Interface |

## License

Copyright 2026 Synapsis Publishing. The extension, the server, the web app and the CLI are free software under the [GNU Affero General Public License, version 3](LICENSE). You can use them for any purpose, at work too. If you change them and give them to others, or let others use them over a network, you must give those people your source code under the same license: on a server that you have changed, make the "Source code" link of its pages lead to it.

For another license, [open an issue](https://github.com/synpub/pocket-kanban/issues). Versions 1.x keep the PolyForm Noncommercial License with which they were published. To take part, read [how to contribute](CONTRIBUTING.md); to report a security problem, [write in private](SECURITY.md).

The backgrounds of the whiteboards are drawn for this project after the canvases of [Strategyzer](https://www.strategyzer.com). The Business Model Canvas is under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), and so is our drawing of it.

The libraries and the font included in the extension keep their own licenses, listed in the `THIRD-PARTY-NOTICES.txt` file of each build.
