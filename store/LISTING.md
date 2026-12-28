# Chrome Web Store listing

Texts and answers for the developer dashboard. The package comes from `npm run zip`: it is `dist/pocket-kanban-1.0.0-chrome.zip`.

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

**Single purpose**: Manage personal kanban boards, stored only on the user's computer.

| Permission | Why |
| --- | --- |
| `storage` | Remembers the board and the column last used in the popup, to propose them again for the next card. |
| `unlimitedStorage` | Boards can have attachments, up to 20 MB each, and exist only in the browser. Without this permission Chrome could refuse to save them, or clear them when the disk is almost full. |
| `alarms` | Only when the user has connected a server: tries again, later, to send to it the changes made on its boards without a connection. |
| `activeTab` | When the user clicks the icon or uses its shortcut, reads the title and the address of the current tab, to propose them for a new card. Nothing else of the page is read. |

**Remote code**: No. All the code is in the package.

**Data usage**: the store asks to declare data also when it never leaves the computer ([question 3 of its FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)). Tick two:

- **Website content**: the title and the link of the pages that the user adds as cards.
- **Personally identifiable information**: the names of the people that the user assigns cards to.

Leave the others empty: in particular, the extension does not keep a list of the pages visited.

Then tick the three certifications. They are all true: no data is sold or transferred, used for other purposes, or used for credit.

**Privacy policy**: https://github.com/synpub/pocket-kanban/blob/main/PRIVACY.md

## Before sending it for review

1. The repository must be public, or the links to the privacy policy and to the questions do not work.
2. Try the package itself: unzip it, load it from `chrome://extensions`, and add a card from a web page with the icon.
