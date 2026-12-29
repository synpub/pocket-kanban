# Pocket Kanban privacy policy

Last updated: December 29, 2026

Synapsis Publishing, which makes Pocket Kanban, receives no data from it: it runs no servers, and there are no analytics and no advertising. Nothing is sold or shared.

What you do with Pocket Kanban stays in one of two places:

- **the boards on your computer**, which never leave it;
- **the shared boards**, only if you use them, which are on the server of an organization: yours, or that of whoever invited you.

## Boards on your computer

They need no account and no server. Everything below is stored only in your browser:

- your boards: columns, cards, descriptions, checklists, comments, and the names of the people you add
- the files you attach to the cards
- the history of what was done on each board, which is what makes undo possible
- the title and the address of the web pages you add as cards
- your settings, and texts you have not finished writing

The pages of these boards are not allowed to connect to the network: Chrome itself blocks their requests. The only way for one of these boards to reach a server is that you choose to copy it there. A link that you click opens that website, as on any page.

It is not encrypted by Pocket Kanban: whoever can use your computer and your Chrome profile can read it.

## Shared boards

Nothing here applies until you connect the extension to a server, or open the web page of one.

A server is installed by an organization on its own Cloudflare account. **That organization decides who can see what, and is responsible for the data on it.** Synapsis Publishing has no access to it. Ask the organization, not us, to see, correct or delete your data.

What the extension or the web page sends to that server, and only to it:

- your first name, last name, nickname and password. The server keeps only a hash of the password, from which it cannot be read back
- what you do on its boards: columns, cards, texts, comments, files, and when you did it
- the board that you copy there, if you do, with its attachments and its history
- the web pages that you add as cards to one of its boards, with their title and address
- the name of your browser and of your system, to show you where you are signed in
- which notifications you want, and which you have read

The server also remembers, for 180 days, the browsers from which somebody has signed in, with a cookie, and the names of the people who were invited, until 30 days after their invitation has expired. To slow down whoever tries to guess passwords, it keeps a code computed from the network address of the attempts: it is deleted the first time that somebody signs in after a day. The nickname and the name of each person can be seen by those on the same boards and by the admins.

**These boards are not end-to-end encrypted.** Whoever manages the server and its Cloudflare account can read everything on it, and so can [Cloudflare](https://www.cloudflare.com/privacypolicy/), where it runs. If the organization has chosen another storage for the attachments, who runs that storage can read those. The backups made by the organization contain everything too.

In your browser there is a copy of the shared boards you have opened, what you have not sent yet, and your access to the server. Signing out, or disconnecting the server, deletes them.

### Notifications

The extension asks the servers you have connected how many notifications you have, every 5 minutes while Chrome is open. If you turn on the system notifications in the web page of a server, the server keeps the address that your browser gives it for this, and they pass through the push service of your browser (of Google, Mozilla, Microsoft or Apple). It sees that something has arrived, not what: the message is empty.

## When it reads a page

Only when you click the Pocket Kanban icon, or use its shortcut. It then reads the title and the address of the tab in front, and nothing else of the page, to propose them for a new card. They are kept only if you add the card. It does not follow your browsing.

## Files you export

Exporting a board creates a file with its cards, attachments, archive and history, including texts that were changed and comments that were deleted. That file is yours: Pocket Kanban does not know where it goes, and whoever gets it can read it.

## Deleting your data

On your computer, you can delete a board, or delete single cards and columns forever from the archive. What you change or delete in other ways stays in the history of the board, so that you can undo it:

- the texts and the deleted comments of a card, until the card is deleted forever
- the names of a column, until the column is deleted forever
- the files you remove, for 30 days: they are deleted the next time you open Pocket Kanban after that
- the names of the board, of its labels and of its people, even those you changed or removed, until the board is deleted

Deleting a board deletes all of this at once. Removing the extension deletes everything it has on your computer, except the files you exported. It deletes nothing on the servers: disconnect them first, so that your access ends there too.

On a server, the same is true of its boards. Cloudflare can still recover what was deleted there for 30 days. An admin can also remove a person, and have their name replaced everywhere with "Former member". The names written inside texts, and the backups already made, are not changed.

## Limited use

The use of information by Pocket Kanban complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including the Limited Use requirements. The information is used only to show, manage and share your boards. It is transferred only to the servers that you connect, and never used for advertising or credit, or read by people at Synapsis Publishing.

## Questions

Write to Synapsis Publishing by [opening an issue](https://github.com/synpub/pocket-kanban/issues). Issues are public: do not put anything private in them.
