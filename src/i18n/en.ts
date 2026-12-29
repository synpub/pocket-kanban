import { grammarOf } from './grammar';
import { org } from './org/en';

const { quote: q, quoteOr: or, number, count, stop } = grammarOf('en', '“', '”');
const cards = (n: number): string => count(n, 'card', 'cards');
const files = (n: number): string => count(n, 'file', 'files');
const inCard = (card: string | undefined): string => ` in ${or(card, 'a card')}`;
const toward = (up: boolean | null): string => (up === null ? '' : up ? ' up' : ' down');

/**
 * Every text of the interface. The other languages have the type of this one: one that lacks a text
 * does not compile. Each function is a whole sentence, because the order of the words changes.
 */
export const en = {
  org,

  /** Shown by Chrome itself. */
  chrome: {
    description: 'A kanban board that lives in Chrome. Private on your computer, or shared through a server of your own.',
    addCard: 'Add a card to Pocket Kanban',
  },

  buttons: {
    add: 'Add', apply: 'Apply', cancel: 'Cancel', clearFilters: 'Clear filters', close: 'Close', delete: 'Delete', deleteForever: 'Delete forever',
    done: 'Done', edit: 'Edit', redo: 'Redo', remove: 'Remove', rename: 'Rename', replace: 'Replace', restore: 'Restore', save: 'Save', undo: 'Undo',
  },
  redoKeys: 'Redo (Ctrl+Shift+Z, ⌘⇧Z)',
  undoKeys: 'Undo (Ctrl+Z, ⌘Z)',
  dragHandle: 'Drag, or press the up and down arrows',
  moveWithArrows: (what: string): string => `Move ${what}: up and down arrows`,
  removeIt: (what: string): string => `Remove ${what}`,
  list: (names: readonly string[]): string => names.join(', '),
  quote: q,
  /** Many texts of the user, one after the other. */
  quoteAll: (texts: readonly string[]): string => texts.map(q).join(', '),
  number,
  /** Between day, month and year, when they are all numbers. */
  dateSeparator: '/',
  fileSize: { units: ['B', 'KB', 'MB'] as readonly string[] },
  tooLong: (limit: number): string => `This text is too long: at most ${number(limit)} characters fit.`,
  colors: {
    red: 'red', orange: 'orange', yellow: 'yellow', green: 'green', teal: 'teal', blue: 'blue', purple: 'purple', pink: 'pink', brown: 'brown', gray: 'gray',
  },

  errors: {
    'not-found': 'This board no longer exists.',
    'invalid-op': 'This change is no longer possible. The board may have changed in the meantime.',
    'limit': 'There is no room for more here. Remove something you do not need, and try again.',
    'missing-file': 'The file could not be read. Try adding it again.',
    'file-too-large': 'The file is larger than 20 MB.',
    'storage-full': 'There is no space left, so the change was not saved. Free some space on your disk, or delete some attachments.',
    'outdated': 'Pocket Kanban has been updated. Reload this page to go on.',
    'read-only': 'You can only read this board.',
    'storage': 'The change could not be saved. Please try again.',
    'not-a-board': 'This file is not a board exported from Pocket Kanban.',
    'damaged-file': 'This file is damaged, so nothing was imported.',
    'newer-file': 'This file was made by a newer version of Pocket Kanban. Update it, and try again.',
    'too-large-for-a-file': 'A file can hold a board of up to 500 MB, attachments included. This one is larger.',
    'unknown': 'Something went wrong. Please try again.',
  },

  page: {
    history: 'History',
    archive: 'Archive',
    settings: 'Settings',
    help: 'Help',
    cardHelp: 'Press Enter to open, F2 to edit the title, Shift and an arrow to move, Delete to archive.',
    columnHelp: 'Press Enter to rename, Shift and an arrow to move.',
    messages: 'Messages',
    notSaved: 'Texts not saved',
    welcome: 'Your board, in your pocket',
    welcomeText: 'Cards and columns stay in this browser, on this computer. No account needed.',
    createBoard: 'Create a board',
    importBoard: 'Import a board',
  },

  /** What is said after something was done, or could not be. */
  said: {
    boardDeleted: 'The board was deleted.',
    boardDeletedUnsaved: 'The board was deleted in another tab, before this was saved:',
    cardAdded: (card: string, col: string): string => `${q(card)} added to ${col}`,
    cardMoved: (card: string, col: string, place: number, total: number): string => `${q(card)} moved to ${col}, position ${number(place)} of ${number(total)}`,
    cardArchived: (card: string): string => `${q(card)} archived`,
    cardHidden: (card: string, col: string): string => `${q(card)} is in ${q(col)}, but the filters hide it.`,
    /** The card that is open. `unsaved` if the texts that were not saved follow. */
    cardGone: (archived: boolean, inOtherTab: boolean, unsaved: boolean): string =>
      `This card was ${archived ? 'archived' : 'deleted'}${inOtherTab ? ' in another tab' : ''}${unsaved ? ', before this was saved:' : '.'}`,
    cardDeletedUnsaved: 'The card was deleted before this was saved:',
    partRemoved: (inOtherTab: boolean): string => `What this belonged to was removed${inOtherTab ? ' in another tab' : ''}:`,
    changedElsewhere: 'Not saved, because it was changed in the meantime:',
    notAdded: 'Not added:',
    noColumn: 'Not added, because its column is no longer here:',
    fromClosedTab: 'This was being written in another tab, now closed:',
    columnAdded: (col: string): string => `Column ${q(col)} added`,
    columnMoved: (col: string, place: number, total: number): string => `Column ${q(col)} moved, position ${number(place)} of ${number(total)}`,
    columnArchived: (col: string): string => `Column ${q(col)} archived, with its cards`,
    filtered: (shown: number, total: number): string => `${number(shown)} of ${cards(total)} shown`,
    notFiltered: 'All the cards are shown',
  },

  archiving: {
    button: 'Archive',
    card: (card: string): string => `Archive ${q(card)}?`,
    column: (col: string): string => `Archive the column ${q(col)}?`,
    notDeleted: 'It leaves the board, but it is not deleted.',
    withCards: (n: number): string => `It leaves the board with its ${cards(n)}, but nothing is deleted.`,
  },

  boards: {
    menu: 'Boards',
    fileToImport: 'Board to import',
    new: 'New board',
    create: 'Create board',
    items: {
      new: 'New board…', import: 'Import a board…', rename: 'Rename board…', color: 'Board color…', forecast: 'Estimates and working hours…', duplicate: 'Duplicate board', export: 'Export board…', delete: 'Delete board…',
    },
    rename: 'Rename board',
    name: 'Name',
    /** The name of a duplicate. */
    copyOf: (board: string): string => `Copy of ${board}`,
    duplicated: (board: string): string => `This is the copy of ${q(board)}.`,
    colorOf: (board: string): string => `Color of ${q(board)}`,
    colorOfSettings: 'As in the settings',
    exporting: 'Preparing the file…',
    exported: (board: string): string => `${q(board)} exported.`,
    importing: 'Importing…',
    imported: (board: string): string => `${q(board)} imported.`,
    missing: (n: number): string => `The content of ${files(n)} was not in it.`,
    export: (board: string): string => `Export ${q(board)}`,
    exportButton: 'Export',
    exportText: 'You get a ZIP file with the whole board and its attachments. Import it to have the same board here again, or on another computer.',
    exportWarning: 'It also has the archive and the history: anyone you give it to can read texts that were changed, and comments that were deleted.',
    delete: (board: string): string => `Delete ${q(board)}?`,
    deleteText: 'All its columns, cards and attachments will be deleted. This cannot be undone.',
    /** Followed by the button. */
    copyFirst: 'You may want a copy: ',
    exportFirst: 'Export it first',
    /** Around the name of the board. */
    typeToConfirm: ['Type ', ' to confirm'] as readonly [string, string],
  },

  help: {
    sections: {
      start: {
        title: 'Start here',
        text: [
          'A board has columns, and columns have cards. Cards go from left to right as the work moves on.',
          'Add a card with the button at the bottom of a column. Press Enter after a title to write the next one.',
          'Click the name of a column to change it. Its menu moves it, archives it, or says that the cards in it are completed.',
          'Click the name of the board, at the top, to change board, create another one, or rename, color, duplicate, export and delete this one.',
        ] as [string, string, string, string],
      },
      cards: {
        title: 'Inside a card',
        text: [
          'Click a card to open it: due date, labels, people, description, checklists, files and comments. What you write saves itself; a comment needs its button. The color is a stripe on the card, and fills its note on the whiteboards.',
          'Descriptions and comments have buttons for bold, lists, links and more. Markdown works too.',
          'Each file can be up to 20 MB. You can also drop files on the open card, or paste them.',
          'At the bottom, Timeline tells everything that happened to the card.',
        ] as [string, string, string, string],
      },
      order: {
        title: 'Moving and priority',
        text: [
          'Drag a card within its column or to another one. Drag a column by its name.',
          'The number on a card is its place in the column: 1, at the top, comes first.',
        ] as [string, string],
      },
      needs: {
        title: 'Dependencies and responsibility',
        text: [
          'In a card, Depends on lists the cards that it needs. The card then shows how many of them are completed, as in 1/3.',
          'The button with the arrow, next to the funnel, draws a line from each card to those it depends on.',
          'A card can be assigned to more than one person: the first is the most responsible. Drag the names to change their order.',
        ] as [string, string, string],
      },
      whiteboards: {
        title: 'Whiteboards',
        text: [
          'A whiteboard shows the same cards as notes, that you can put where you like. The first button at the top goes from the columns to a whiteboard, and creates new ones.',
          'It can have a background with areas, like the Business Model Canvas. It is chosen when the whiteboard is created, and cannot be changed later. Pinch on the touchpad, or turn the wheel while holding Ctrl or ⌘, to make it larger or smaller.',
          'The cards that you have not placed yet are on the left. Dragging a note back there takes it off the whiteboard, not off the board. A new note is also a new card, in the first column.',
        ] as [string, string, string],
      },
      forecast: {
        title: 'Estimates and forecast',
        text: [
          'In a card, Estimate says how long it should take. Longer work is better split into smaller cards that depend on each other.',
          'Forecast, in the first button at the top, shows when each card would be done, as in a Gantt chart. Everybody goes on with one card at a time, starting from the columns on the right and from the top of each. A card counts for the first person it is assigned to, and waits for those it depends on.',
          'A red line is the due date: a card that ends after it is late. A dashed bar has no estimate, and counts as much as the board says. To change the forecast, change the cards.',
          'The menu of the board has the rules for the estimates, and the working days and hours. The menu of a column can say that its cards are not planned, as for ideas: the forecast leaves them out.',
        ] as [string, string, string, string],
      },
      filter: {
        title: 'Finding cards',
        text: [
          'The funnel at the top searches titles and descriptions, and shows only the cards you choose: overdue, with a label, assigned to a person, and so on.',
          'The other cards are only hidden, and only in this tab.',
        ] as [string, string],
      },
      undo: {
        title: 'Undoing',
        text: [
          'The arrows at the top undo and redo what was done on the board, one step at a time, even after closing Chrome. The clock shows the whole history.',
          'A deleted board, and what you delete forever from the archive, cannot come back.',
        ] as [string, string],
      },
      archive: {
        title: 'Archiving',
        text: [
          'Archiving takes a card or a column off the board without deleting it. The box at the top opens the archive, to restore things or delete them forever.',
        ] as [string],
      },
      popup: {
        title: 'From any page',
        text: [
          'The Pocket Kanban icon in Chrome adds a card with the title and the address of the page you are on. The shortcut is Ctrl+Shift+K (⌘⇧K on a Mac); to change it, open chrome://extensions/shortcuts.',
          'If you do not see the icon, click the puzzle piece in Chrome, then the pin next to Pocket Kanban.',
        ] as [string, string],
      },
      settings: {
        title: 'Settings',
        text: [
          'The gear at the top changes theme, color, language and dates, what the cards show, and the columns of new boards. It also tells how much space the attachments take.',
        ] as [string],
      },
      sharing: {
        title: 'Sharing boards',
        text: [
          'To work on the same board with others, somebody installs a server for your organization, on a free account. The guide is on GitHub, together with the source code.',
          'To see its boards here too, choose Connect to a server… in the menu of the boards. A board made here can then be copied to the server, from the same menu, by an admin.',
          'Shared boards are on that server, and whoever manages it can read them. Those made here are never sent there by themselves.',
        ] as [string, string, string],
      },
      data: {
        title: 'Your data, and a copy of it',
        text: [
          'The boards made here stay in this browser, on this computer. They need no account, and Chrome does not let them send anything anywhere.',
          'So there is no other copy: removing the extension deletes your boards. Now and then, export those that matter from the menu of the board.',
          'Importing the file brings the board back, also on another computer. It is always added as a new board.',
        ] as [string, string, string],
      },
    },
    questions: 'Questions and problems',
    questionsText: 'The source code and the list of known problems are public, on GitHub.',
    ask: 'Ask a question',
    privacy: 'Privacy policy',
    version: (number: string): string => `Version ${number}`,
  },

  shortcuts: {
    title: 'Keyboard shortcuts',
    text: '?, F, undo and redo always work. The others work once a card or a column name is selected: press Tab to reach the board.',
    keys: [
      ['Arrows', 'Go to another card'],
      ['Shift + arrows', 'Move the card, or the column when its name is selected'],
      ['Enter', 'Open the card, or rename the column'],
      ['F2', 'Edit the title of the card'],
      ['N', 'Add a card to this column'],
      ['Delete', 'Archive the card; on a whiteboard, take the note off it'],
      ['F', 'Search and filter the cards'],
      ['Ctrl + Z, ⌘Z', 'Undo the last action'],
      ['Ctrl + Shift + Z, ⌘⇧Z', 'Redo what was undone'],
      ['?', 'Open this help'],
    ] as readonly (readonly [string, string])[],
  },

  column: {
    /** Of a new board, unless the user has chosen others. */
    initial: { toDo: 'To do', doing: 'Doing', done: 'Done' },
    addColumn: 'Add a column',
    addColumnButton: 'Add column',
    name: 'Column name',
    addCard: 'Add a card',
    addCardButton: 'Add card',
    menuOf: (col: string): string => `Column menu: ${col}`,
    menu: (col: string): string => `Column ${col}`,
    completes: 'Cards here are completed',
    unplanned: 'Cards here are not planned',
    moveLeft: 'Move left',
    moveRight: 'Move right',
    archive: 'Archive column',
    cards,
    cardsShown: (shown: number, total: number): string => `${number(shown)} of ${cards(total)} shown`,
  },

  /** On the board. */
  card: {
    role: 'card',
    title: 'Card title',
    editTitle: 'Edit title',
    place: 'Its place in the column',
    spokenPlace: (place: number, total: number): string => `number ${number(place)} of ${number(total)}`,
    due: 'Due date',
    overdue: 'Overdue',
    dueToday: 'Due today',
    checks: (done: number, total: number): string => `${number(done)} of ${count(total, 'item', 'items')} done`,
    comments: (n: number): string => count(n, 'comment', 'comments'),
    needs: (done: number, total: number): string => `${number(done)} of ${count(total, 'dependency', 'dependencies')} completed`,
    estimate: (time: string): string => `Estimated: ${time}`,
    files,
    spokenColor: (color: string): string => `color ${color}`,
    spokenLabel: (label: string): string => `label ${label}`,
    spokenDue: (day: string, overdue: boolean): string => `${overdue ? 'overdue' : 'due'} ${day}`,
    spokenPeople: (people: string): string => `assigned to ${people}`,
  },

  filter: {
    button: 'Filter',
    buttonKeys: 'Filter the cards (F)',
    box: 'Filters',
    active: 'Active filters',
    /** After their number, for screen readers. */
    on: (_: number): string => ' on',
    search: 'Search titles and descriptions',
    clearSearch: 'Clear the search',
    remove: (filter: string): string => `Remove the filter ${filter}`,
    shown: (shown: number, total: number): string => (total && !shown ? 'No card matches' : `${number(shown)} of ${cards(total)}`),
    due: 'Due date', labels: 'Labels', people: 'Assigned to', state: 'Status',
    overdue: 'Overdue', today: 'Due today', week: 'Within 7 days', month: 'Within 30 days', noDay: 'No due date',
    open: 'Not completed', done: 'Completed', nobody: 'Nobody', noLabel: 'No label',
    noLabels: 'No labels yet. Open a card to add one.',
    noPeople: 'No people yet. Open a card to assign it to somebody.',
  },

  /** A card, open. */
  detail: {
    visited: 'Cards already seen',
    back: (title?: string): string => (title === undefined ? 'Back' : `Back: ${title}`),
    forward: (title?: string): string => (title === undefined ? 'Forward' : `Forward: ${title}`),
    color: 'Color',
    noColor: 'No color',
    title: 'Title',
    column: 'Column:',
    move: 'Move to a column',
    created: (when: string): string => `Created ${when}`,
    timeline: 'Timeline',
    noChanges: 'No changes yet.',
    due: 'Due date',
    chooseDate: 'Choose a date',
    description: 'Description',
    addDescription: 'Add a description…',
    writeDescription: 'Write a description',
    table: 'Table',
  },

  calendar: {
    title: 'Choose the due date', today: 'Today', previousYear: 'Previous year', previousMonth: 'Previous month', nextMonth: 'Next month', nextYear: 'Next year',
  },

  labels: {
    title: 'Labels', edit: 'Edit labels', done: 'Done with labels', name: 'Label name', new: 'New label', none: 'None', color: 'Color',
  },
  people: {
    title: 'Assigned to', edit: 'Edit assigned to', done: 'Done with assigned to', name: 'Name', new: 'New person', none: 'None',
    main: 'Main responsible',
    moved: (person: string, place: number, total: number): string => `${person}: place ${number(place)} of ${number(total)}`,
  },
  picker: {
    edit: (name: string): string => `Edit ${name}`,
    delete: (name: string): string => `Delete ${q(name)}?`,
    onCards: (n: number): string => `It will be taken off ${cards(n)}.`,
    onNoCard: 'It is not on any card.',
    deleted: (name: string): string => `${q(name)} deleted`,
  },

  /** The cards that a card depends on. */
  needs: {
    title: 'Depends on',
    edit: 'Edit the dependencies',
    finish: 'Done with the dependencies',
    none: 'Nothing',
    search: 'Search the cards of this board',
    notFound: 'No card that can be added has these words.',
    progress: (done: number, total: number): string => `${number(done)}/${number(total)} completed`,
    completed: 'Completed',
    archived: 'Archived',
    open: (card: string): string => `Open ${card}`,
    remove: (card: string): string => `Remove the dependency on ${card}`,
    lines: 'Dependencies',
    linesHint: 'Show the dependencies between the cards',
    noLines: 'No card shown here depends on another one.',
  },

  whiteboards: {
    view: 'View',
    title: 'Whiteboards',
    columns: 'Columns',
    new: 'New whiteboard…',
    newTitle: 'New whiteboard',
    create: 'Create whiteboard',
    background: 'Background',
    backgroundHint: 'It cannot be changed later.',
    backgrounds: { 'blank': 'Blank', 'business-model': 'Business Model Canvas', 'value-proposition': 'Value Proposition Canvas' },
    rename: 'Rename whiteboard…',
    renameTitle: 'Rename whiteboard',
    delete: 'Delete whiteboard…',
    deleteQuestion: (name: string): string => `Delete the whiteboard ${q(name)}?`,
    deleteText: 'The cards stay on the board. Only their places here are lost.',
    deleted: (name: string): string => `Whiteboard ${q(name)} deleted`,
    dock: 'To be placed',
    addNote: 'Add a note',
    notAdded: 'Not added, because its whiteboard is no longer here:',
    noColumns: 'Add a column first: every card is in one.',
    dockEmpty: 'Every card is on the whiteboard.',
    dockFiltered: 'The filters hide the others.',
    note: 'note',
    noteHelp: 'Press Enter to open, Shift and an arrow to move, Delete to take it off the whiteboard.',
    dockHelp: 'Press Enter to open, Shift and the right arrow to put it on the whiteboard.',
    placed: (card: string): string => `${q(card)} put on the whiteboard`,
    docked: (card: string): string => `${q(card)} taken off the whiteboard`,
    moved: (card: string, x: number, y: number): string => `${q(card)} moved: ${number(x)}% from the left, ${number(y)}% from the top`,
    credit: 'Based on a canvas by Strategyzer',
    smaller: 'Smaller', larger: 'Larger', fit: 'As wide as the window',
    areas: {
      partners: 'Key partners', activities: 'Key activities', resources: 'Key resources', value: 'Value propositions', relationships: 'Customer relationships',
      channels: 'Channels', segments: 'Customer segments', costs: 'Cost structure', revenues: 'Revenue streams',
      valueMap: 'Value map', products: 'Products and services', gainCreators: 'Gain creators', painRelievers: 'Pain relievers',
      profile: 'Customer profile', gains: 'Gains', pains: 'Pains', jobs: 'Customer jobs',
    },
  },

  estimates: {
    title: 'Estimate',
    none: (usual: string): string => `None (counts as ${usual})`,
    over: (longest: string): string => `Over ${longest}, the longest estimate of this board.`,
    hint: 'Longer work is better split into smaller cards, linked by their dependencies.',
  },

  /** The cards along the time, and the rules for it. */
  forecast: {
    name: 'Forecast',
    end: (when: string): string => `All done by ${when}`,
    late: (n: number): string => `${count(n, 'late card', 'late cards')}`,
    lateHint: 'Go to the next late card',
    lateBy: (time: string): string => `late by ${time}`,
    unplanned: (n: number): string => `${cards(n)} not planned`,
    guessed: (n: number, each: string): string => `${cards(n)} without an estimate, ${each} each`,
    noEstimate: (usual: string): string => `No estimate: counts as ${usual}`,
    due: (day: string): string => `Due ${day}`,
    missing: (names: string): string => `Depends on cards that are not in the forecast: ${names}`,
    nobody: 'Not assigned',
    group: (n: number, time: string): string => `${cards(n)}, ${time}`,
    spoken: (person: string, start: string, end: string): string => `${person}, from ${start} to ${end}`,
    others: (people: string): string => `With ${people}`,
    empty: 'Nothing to plan: there are no cards to do.',
    filtered: 'No card matches the filters.',
    barHelp: 'Press Enter to open, an arrow to go to another card.',
    scale: 'Scale', hours: 'Hours', byDay: 'Days', weeks: 'Weeks', today: 'Today',
    rules: 'Estimates and working hours',
    rulesHint: 'They belong to this board. The estimates already given to its cards do not change.',
    step: 'Estimates go by', longest: 'Longest estimate', usual: 'A card without an estimate counts as',
    moved: (before: string): string => `It was ${before}, which is not offered any more.`,
    days: 'Working days', noDays: 'Choose at least one day.', from: 'From', to: 'To',
  },

  checklists: {
    title: 'Checklists',
    add: 'Add a checklist',
    newName: 'Name of the new checklist',
    /** What it is called, until the user changes it. */
    initial: 'Checklist',
    name: 'Checklist name',
    progress: 'Progress',
    done: (done: number, total: number): string => `${number(done)} of ${number(total)} done`,
    item: 'Item',
    addItem: 'Add an item',
    notAdded: 'This item could not be added:',
    removeItem: 'Remove this item?',
    removeItemText: (item: string): string => `${q(item)} will be removed from the checklist.`,
    itemRemoved: (item: string): string => `${q(item)} removed`,
    remove: 'Remove the checklist',
    removeNamed: (list: string): string => `Remove the checklist ${list}`,
    removeQuestion: (list: string): string => `Remove the checklist ${q(list)}?`,
    withItems: (n: number): string => `Its ${count(n, 'item', 'items')} will be removed too.`,
    noItems: 'It has no items.',
    removed: (list: string): string => `Checklist ${q(list)} removed`,
  },

  comments: {
    title: 'Comments',
    write: 'Write a comment',
    send: 'Comment',
    editing: 'Edit comment',
    /** After the date. */
    edited: ' (edited)',
    replace: 'Replace the newer text?',
    replaceText: (now: string): string => `This comment was changed in the meantime, and now it is: ${q(now)}`,
    delete: 'Delete this comment?',
    deleteText: 'It will be removed from the card.',
    deleted: 'Comment deleted',
  },

  files: {
    title: 'Files',
    add: 'Add files…',
    toAdd: 'Files to add',
    adding: 'Adding…',
    hint: 'You can also drop files here, or paste them. Up to 20 MB each.',
    missing: 'The content of this file is missing.',
    failed: (file: string, why: string): string => `${q(file)}: ${why}`,
    tooLarge: (names: string, _: number): string => `Not added, because larger than 20 MB: ${names}.`,
    othersNotSaved: 'The other files could not be saved.',
    added: (n: number): string => `${files(n)} added`,
    open: (file: string): string => `Open ${file}`,
    download: (file: string): string => `Download ${file}`,
    remove: (file: string): string => `Remove ${q(file)}?`,
    removeText: 'You can undo this for 30 days. Then its content is deleted.',
    removed: (file: string): string => `${q(file)} removed`,
  },

  editor: {
    toolbar: (field: string): string => `Format: ${field}`,
    bold: 'Bold', italic: 'Italic', strike: 'Strikethrough', code: 'Code', heading: 'Heading', bullets: 'Bulleted list', numbers: 'Numbered list', quote: 'Quote', codeBlock: 'Code block',
    link: 'Link',
    address: 'Address of the link',
    wrongAddress: 'Only http and https addresses can be links.',
    /** As written on the keys, except on a Mac. */
    keys: { Mod: 'Ctrl', Shift: 'Shift', Alt: 'Alt' },
  },

  archive: {
    search: 'Search the archive',
    showMore: 'Show more',
    columns: 'Columns', archivedColumns: 'Archived columns',
    cards: 'Cards', archivedCards: 'Archived cards',
    empty: 'The archive is empty. Cards and columns you archive are kept here.',
    notFound: 'Nothing in the archive has these words.',
    restore: (name: string): string => `Restore ${name}`,
    deleteForever: (name: string): string => `Delete forever ${name}`,
    from: (col: string, archived: boolean): string => `From ${q(col)}${archived ? ', which is in the archive too' : ''}`,
    columnRestored: (col: string): string => `Column ${q(col)} restored, with its cards`,
    cardRestored: (card: string, col: string): string => `${q(card)} restored to ${q(col)}`,
    delete: (name: string): string => `Delete ${q(name)} forever?`,
    deleteCard: 'It will be deleted with its comments, its files and its history. This cannot be undone.',
    deleteColumn: (n: number): string => `${n ? `It will be deleted with its ${cards(n)}, and with everything in them.` : 'There are no cards in it.'} This cannot be undone.`,
    deleted: (name: string): string => `${q(name)} deleted forever.`,
  },

  settings: {
    language: 'Language',
    languageOfChrome: (name: string): string => `As Chrome: ${name}`,
    appearance: 'Appearance',
    theme: 'Theme', system: 'As the system', light: 'Light', dark: 'Dark',
    color: 'Color',
    colorHint: 'A board can have its own color: choose it from the menu of the board.',
    cardsAndColumns: 'Cards and columns',
    cards: 'Cards', comfortable: 'Comfortable', compact: 'Compact',
    columns: 'Columns', narrow: 'Narrow', normal: 'Normal', wide: 'Wide',
    show: 'On the cards, show',
    parts: {
      number: 'Number', labels: 'Labels', due: 'Due date', estimate: 'Estimate', people: 'People', checks: 'Checklist items done', needs: 'Dependencies completed', comments: 'Number of comments', files: 'Number of files',
    },
    showHint: 'Opening a card always shows everything.',
    dates: 'Dates',
    format: 'Format',
    asLanguage: (example: string): string => `As the language: ${example}`,
    dayFirst: (example: string): string => `Day first: ${example}`,
    monthFirst: (example: string): string => `Month first: ${example}`,
    yearFirst: (example: string): string => `Year first: ${example}`,
    week: 'The week starts on', weekOfLanguage: 'As the language', monday: 'Monday', sunday: 'Sunday',
    newBoards: 'New boards and cards',
    newColumn: 'New column',
    columnName: (place: number): string => `Name of column ${number(place)}`,
    completed: 'Completed',
    completedIn: (col: string): string => `Completed, ${col}`,
    columnMoved: (col: string, place: number, total: number): string => `${col}: ${number(place)} of ${number(total)}`,
    newBoardsHint: 'These are the columns of the next boards you create.',
    newCards: 'Add new cards', top: 'At the top of the column', bottom: 'At the bottom of the column',
    behavior: 'Behavior',
    confirm: 'Ask before archiving or removing something',
    confirmHint: 'What cannot be undone always asks.',
    animate: 'Animate the cards when they move',
    space: 'Space used by attachments',
    spaceHint: 'A file in more than one board is saved only once.',
    spaceOfRemoved: (used: string, removed: string): string => `${used}, and ${removed} of removed files, kept for 30 days`,
    export: 'Export…',
    exportNamed: (board: string): string => `Export ${board}…`,
    initial: 'Initial settings',
    initialHint: 'Everything on this page goes back to how it was at the beginning. Your boards stay as they are.',
    reset: 'Restore the initial settings',
    resetQuestion: 'Restore the initial settings?',
    resetText: 'What you have chosen on this page is lost. Your boards are not touched.',
    resetDone: 'The initial settings are back.',
  },

  popup: {
    page: 'Add to Pocket Kanban',
    title: 'New card',
    openBoard: 'Open board',
    createBoard: 'Create a board',
    noBoards: 'Create your first board, then add cards to it from any page.',
    cardTitle: 'Title', link: 'Link', board: 'Board', column: 'Column',
    add: 'Add card',
    noColumns: 'This board has no columns: open it and add one.',
    writeTitle: 'Write a title.',
    wrongLink: 'This is not the address of a web page.',
  },

  /** The two sides of a change of a long text, and what surrounds the list. */
  history: {
    empty: 'Nothing has been done yet.',
    showOlder: 'Show older',
    failed: 'The history could not be read.',
    you: 'You',
    somebody: 'Somebody',
    more: (n: number): string => `And ${count(n, 'other change', 'other changes')}`,
    compare: 'Compare the two versions',
    before: 'Before',
    after: 'After',
    emptyText: 'Empty',
    undo: 'Undo',
    redo: 'Redo',
  },

  /** After an undo or a redo. `what` is one of the sentences of `did`. */
  step: {
    lastAction: 'the last action',
    nothing: { undo: 'There is nothing to undo.', redo: 'There is nothing to redo.' },
    later: { undo: 'Something else was done since. Use Undo to go one step at a time.', redo: 'Something else was done since. Use Redo to go one step at a time.' },
    changed: (what: string): string => stop(`Not undone, because it was changed since: ${what}`),
    changedRedo: 'Not redone, because it was changed since.',
    fileGone: {
      undo: 'Not undone: the file was removed more than 30 days ago, and its content is gone.',
      redo: 'Not redone: the file was removed more than 30 days ago, and its content is gone.',
    },
    undone: (what: string): string => stop(`Undone: ${what}`),
    redone: (what: string): string => stop(`Redone: ${what}`),
    nowArchived: 'It is now in the archive.',
  },

  /** What was done, in the history of the board. A name is missing if it is not known any more. */
  did: {
    cardAdd: (card?: string, col?: string): string => `Added ${or(card, 'a card')} to ${or(col, 'a deleted column')}`,
    cardMoveIn: (up: boolean | null, card?: string, col?: string): string => `Moved ${or(card, 'a card')}${toward(up)} in ${or(col, 'a deleted column')}`,
    cardMoveTo: (card?: string, col?: string, from?: string): string => `Moved ${or(card, 'a card')}${from === undefined ? '' : ` from ${q(from)}`} to ${or(col, 'a deleted column')}`,
    cardArchive: (card?: string): string => `Archived ${or(card, 'a card')}`,
    cardRestore: (card?: string): string => `Took ${or(card, 'a card')} out of the archive`,
    cardPurge: 'Deleted a card forever',
    cardLabel: (on: boolean, label?: string, card?: string): string =>
      (on ? `Added the label ${or(label, 'a deleted label')} to ${or(card, 'a card')}` : `Took off the label ${or(label, 'a deleted label')} from ${or(card, 'a card')}`),
    cardAssign: (on: boolean, person = 'somebody', card?: string): string =>
      (on ? `Assigned ${or(card, 'a card')} to ${person}` : `${or(card, 'A card')} is no longer assigned to ${person}`),
    cardRename: (title: string, card?: string): string => `Renamed ${or(card, 'a card')} to ${q(title)}`,
    cardDesc: (how: 'wrote' | 'changed' | 'removed', card?: string): string =>
      `${{ wrote: 'Wrote', changed: 'Changed', removed: 'Removed' }[how]} the description of ${or(card, 'a card')}`,
    cardColor: (color: string | null, card?: string): string =>
      (color === null ? `Removed the color of ${or(card, 'a card')}` : `Set the color of ${or(card, 'a card')} to ${color}`),
    cardEstimate: (time: string | null, card?: string): string =>
      (time === null ? `Removed the estimate of ${or(card, 'a card')}` : `Estimated ${or(card, 'a card')}: ${time}`),
    cardDue: (day: string | null, card?: string): string =>
      (day === null ? `Removed the due date of ${or(card, 'a card')}` : `Set the due date of ${or(card, 'a card')} to ${day}`),

    cardOrder: (place: number, person = 'somebody', card?: string): string => `Put ${person} in place ${number(place)} among those assigned to ${or(card, 'a card')}`,
    cardNeed: (on: boolean, card?: string, other?: string): string => `${or(card, 'A card')} ${on ? 'now' : 'no longer'} depends on ${or(other, 'a deleted card')}`,
    cardPlace: (how: 'put' | 'moved' | 'took', card?: string, whiteboard?: string): string =>
      `${{ put: 'Put', moved: 'Moved', took: 'Took' }[how]} ${or(card, 'a card')} ${how === 'took' ? 'off' : 'on'} the whiteboard ${or(whiteboard, 'since deleted')}`,
    whiteboardAdd: (name: string): string => `Created the whiteboard ${q(name)}`,
    whiteboardRename: (name: string, whiteboard?: string): string => `Renamed the whiteboard ${or(whiteboard, 'since deleted')} to ${q(name)}`,
    whiteboardRemove: (whiteboard?: string): string => `Deleted the whiteboard ${or(whiteboard, 'with no name')}`,
    boardDescription: 'Changed the description of the board',
    boardColor: 'Changed the color of the board',
    boardNoColor: 'Removed the color of the board',
    boardForecast: 'Changed the estimates and the working hours of the board',
    boardName: (name: string): string => `Named the board ${q(name)}`,
    boardRename: (old: string, name: string): string => `Renamed the board ${q(old)} to ${q(name)}`,
    colAdd: (name: string): string => `Added the column ${q(name)}`,
    colRename: (name: string, col?: string): string => `Renamed the column ${or(col, 'a deleted column')} to ${q(name)}`,
    colDone: (done: boolean, col?: string): string => `The cards in ${or(col, 'a deleted column')} ${done ? 'now' : 'no longer'} count as completed`,
    colUnplanned: (on: boolean, col?: string): string => `The cards in ${or(col, 'a deleted column')} are ${on ? 'not planned any more' : 'planned again'}`,
    colMove: (col?: string): string => `Moved the column ${or(col, 'a deleted column')}`,
    colArchive: (col?: string): string => `Archived the column ${or(col, 'a deleted column')}`,
    colRestore: (col?: string): string => `Took the column ${or(col, 'a deleted column')} out of the archive`,
    colPurge: 'Deleted a column forever, with its cards',
    labelAdd: (name: string): string => `Created the label ${q(name)}`,
    labelColor: (label?: string): string => `Changed the color of the label ${or(label, 'a deleted label')}`,
    labelRename: (name: string, label?: string): string => `Renamed the label ${or(label, 'a deleted label')} to ${q(name)}`,
    labelRemove: (label?: string): string => `Deleted the label ${or(label, 'a deleted label')}`,
    personAdd: (name: string): string => `Added ${name} to the people`,
    personRename: (name: string, person = 'somebody'): string => `Renamed ${person} to ${name}`,
    personNickname: (person: string): string => `Changed the nickname of ${person}`,
    personMerge: (person = 'somebody'): string => `Merged ${person} into another person`,
    personRemove: (person = 'somebody'): string => `Removed ${person} from the people`,
    personErase: 'Erased the name of somebody who left',
    other: 'Changed something',
    purged: 'Something deleted forever',
  },

  /** The same, in the timeline of the card itself, which needs no name. */
  didHere: {
    cardAdd: (col?: string): string => `Created in ${or(col, 'a deleted column')}`,
    cardMoveIn: (up: boolean | null, col?: string): string => `Moved${toward(up)} in ${or(col, 'a deleted column')}`,
    cardMoveTo: (col?: string, from?: string): string => `Moved${from === undefined ? '' : ` from ${q(from)}`} to ${or(col, 'a deleted column')}`,
    cardArchive: 'Archived',
    cardRestore: 'Taken out of the archive',
    cardLabel: (on: boolean, label?: string): string => `${on ? 'Added' : 'Took off'} the label ${or(label, 'a deleted label')}`,
    cardAssign: (on: boolean, person = 'somebody'): string => `${on ? 'Assigned to' : 'No longer assigned to'} ${person}`,
    cardOrder: (place: number, person = 'somebody'): string => `Put ${person} in place ${number(place)} among those it is assigned to`,
    cardNeed: (on: boolean, other?: string): string => `${on ? 'Now' : 'No longer'} depends on ${or(other, 'a deleted card')}`,
    cardPlace: (how: 'put' | 'moved' | 'took', whiteboard?: string): string =>
      `${{ put: 'Put on', moved: 'Moved on', took: 'Taken off' }[how]} the whiteboard ${or(whiteboard, 'since deleted')}`,
    cardDesc: { wrote: 'Wrote the description', changed: 'Changed the description', removed: 'Removed the description' },
    cardColor: (color: string | null): string => (color === null ? 'Removed the color' : `Set the color to ${color}`),
    cardEstimate: (time: string | null): string => (time === null ? 'Removed the estimate' : `Estimated: ${time}`),
    cardDue: (day: string | null): string => (day === null ? 'Removed the due date' : `Set the due date to ${day}`),
  },

  /** Inside a card. The sentences of the history end with `inCard`. */
  didInside: {
    inCard: (what: string, card?: string): string => `${what}${inCard(card)}`,
    listAdd: (name: string): string => `Added the checklist ${q(name)}`,
    listMove: (list?: string): string => `Moved the checklist ${or(list, 'a checklist')}`,
    listRename: (name: string, list?: string): string => `Renamed the checklist ${or(list, 'a checklist')} to ${q(name)}`,
    listRemove: (list?: string): string => `Removed the checklist ${or(list, 'a checklist')}`,
    checkAdd: (item: string, list?: string): string => `Added ${q(item)} to ${or(list, 'a checklist')}`,
    checkRemove: (item?: string, list?: string): string => `Removed ${or(item, 'an item')} from ${or(list, 'a checklist')}`,
    checkRename: (text: string, item?: string): string => `Changed ${or(item, 'an item')} to ${q(text)}`,
    checkTick: (on: boolean, item?: string): string => `${on ? 'Ticked' : 'Unticked'} ${or(item, 'an item')}`,
    checkMoveIn: (up: boolean | null, item?: string, list?: string): string => `Moved ${or(item, 'an item')}${toward(up)} in ${or(list, 'a checklist')}`,
    checkMoveTo: (item?: string, list?: string): string => `Moved ${or(item, 'an item')} to ${or(list, 'a checklist')}`,
    commentAdd: 'Wrote a comment',
    commentSet: 'Changed a comment',
    commentRemove: 'Deleted a comment',
    commentRestore: 'Brought back a comment',
    fileAdd: (file: string): string => `Added the file ${q(file)}`,
    fileRemove: (file?: string): string => `Removed the file ${or(file, 'with no name')}`,
  },
};

export type Words = typeof en;
