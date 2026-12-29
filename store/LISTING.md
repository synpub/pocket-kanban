# Chrome Web Store listing

Texts and answers for the developer dashboard. The package comes from `npm run zip`: it is `dist/pocket-kanban-2.0.0-chrome.zip`.

## Store listing

**Title** and **summary** come from the package, in every language.

**Category**: Workflow & Planning

**Language**: English. Then, for each of the other languages, choose it at the top of the page and add its description and its pictures.

| Language | Description | Pictures (1280×800) |
| --- | --- | --- |
| English | [en.txt](descriptions/en.txt) | `en/1-board.png` to `en/5-popup.png` |
| Italian | [it.txt](descriptions/it.txt) | `it/1-board.png` to `it/5-popup.png` |
| German | [de.txt](descriptions/de.txt) | `de/1-board.png` to `de/5-popup.png` |
| French | [fr.txt](descriptions/fr.txt) | `fr/1-board.png` to `fr/5-popup.png` |
| Spanish | [es.txt](descriptions/es.txt) | `es/1-board.png` to `es/5-popup.png` |

**Store icon**: `../public/icon/128.png`

**Small promo tile**, the same for all the languages: `promo-440x280.png`

**Homepage**: https://github.com/synpub/pocket-kanban

**Support**: https://github.com/synpub/pocket-kanban/issues

## Privacy

**Single purpose**: Manage kanban boards, kept on the user's computer or shared through a server that the user chooses and connects.

| Permission | Why |
| --- | --- |
| `storage` | Remembers the board and the column last used in the popup, to propose them again for the next card. |
| `unlimitedStorage` | Boards can have attachments, up to 20 MB each, and exist only in the browser. Without this permission Chrome could refuse to save them, or clear them when the disk is almost full. |
| `alarms` | Only when the user has connected a server: tries again, later, to send to it the changes made on its boards without a connection, and asks it every 5 minutes how many notifications the user has. |
| `activeTab` | When the user clicks the icon or uses its shortcut, reads the title and the address of the current tab, to propose them for a new card. Nothing else of the page is read. |
| `notifications` (optional) | Asked only when the user turns on the system notifications of a connected server, to say when somebody mentions them, assigns them a card, or does what else they have chosen to be told about. |
| Host permissions `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*` (optional) | Boards can be shared through a server that each organization installs at an address of its own, which cannot be known in advance. When the user connects one, by pasting its code, the extension asks for access to that address only, and gives it back when the server is disconnected. It never reads or changes web pages with it: it only exchanges boards with the server. `localhost` is for who tries a server on their own computer. |

**Remote code**: No. All the code is in the package.

**Data usage**: the store asks to declare data also when it never leaves the computer ([question 3 of its FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)). From version 2.0 the data of the shared boards goes to the server that the user connects. Tick four:

- **Website content**: the title and the link of the pages that the user adds as cards.
- **Personally identifiable information**: the names of the people that the user assigns cards to, and on a server their names and nicknames.
- **Authentication information**: the secret of the session on the servers that the user connects.
- **Personal communications**: the comments that people write to each other on the shared boards.

Leave the others empty: in particular, the extension does not keep a list of the pages visited.

Then tick the three certifications. They are all true: no data is sold, used for other purposes, or used for credit. It is transferred only to the server that the user connects, which is what they ask for.

**Privacy policy**: https://github.com/synpub/pocket-kanban/blob/main/PRIVACY.md

## Before sending it for review

1. The repository must be public, or the links to the privacy policy and to the questions do not work.
2. Try the package itself: unzip it, load it from `chrome://extensions`, and add a card from a web page with the icon.

## Updating from 1.0.0

- Upload the package in **Package**, then change descriptions, pictures, permissions and data usage as above: they are all different from those of 1.0.0.
- `alarms` is the only new permission that Chrome gives by itself, and it has no warning: nobody has to accept anything for the update. The others are optional.
- If the reviewers want to try the shared boards, they need a server. Say so in the notes for them, with a test server and a nickname and password made only for them, and delete both afterwards.
