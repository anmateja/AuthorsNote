# AuthorsNote

A NaNoWriMo writing app: a word processor that tracks how many words you write each day.
Built with Vite, React and TypeScript. The same code runs in two ways:

- **In a browser:** documents are stored in the browser's IndexedDB, and the document list and word counts in its localStorage, so no server is needed.
- **As a Windows desktop app** (Electron): each document is an `.an` file on your computer.

## Run it

Install the dependencies once:

```bash
npm install
```

The browser and desktop versions have separate commands.

### Browser version

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app at http://localhost:5173 while you develop (changes reload instantly) |
| `npm run build` | Builds a static site in `dist/` that you can host anywhere |

The browser version needs no updater: once you upload a new build to your host, visitors get
it the next time they open or refresh the page. Their documents and word counts are kept,
because they live in the browser's storage, not in the site's files.

### Desktop version

| Command | What it does |
|---|---|
| `npm run desktop:dev` | Runs the desktop app against the Vite dev server (changes reload instantly) |
| `npm run desktop:start` | Builds, then runs the desktop app as it will ship |
| `npm run desktop:dist` | Builds the installer locally: `release/AuthorsNote Setup <version>.exe` (signed only if signing is set up) |
| `npm run desktop:release` | Builds, signs and uploads a release that installed apps update to. See [docs/RELEASING.md](docs/RELEASING.md) |

Don't host the output of `desktop:build` (which `desktop:start` and `desktop:dist` run) as a
website. It uses relative file paths meant for loading from disk, so on a website every page
except the home page breaks when refreshed. Use `npm run build` for hosting.

The two versions keep separate data: documents and word counts from the browser don't appear in
the desktop app, and the other way round. To move things across:

- **Word counts and goals:** *Settings → Your data → Export data* saves them to a `.json` file;
  *Import data* in the other version merges it in (see [Backing up and moving your data](#backing-up-and-moving-your-data)).
- **Documents:** export from one version and import into the other. Importing a document counts
  its words for that day, so if you're also importing the word counts, import the data file
  afterwards or expect that day to include the document's words.

## Desktop app (Windows)

What's different on the desktop:

- **New documents are saved straight away** as a file in the default folder:
  `Documents\AuthorsNote`, or the folder chosen in **Settings**. (The app used to be called NaNo Writer, and a `Documents\NaNo Writer` folder that already exists keeps being used.) The file is named after the
  title, and renaming the title renames the file (until you use *Save as*).
- **Spelling dictionaries come with the app:** American, British, Canadian and Australian English, chosen in **Settings**, so spell checking works offline and nothing is downloaded. Where Windows has the language, Electron may use the Windows spell checker instead, and another language only works if Windows has it.
- **Every open, save and export uses the Windows file dialogs**, which start in the last folder
  you used. Export picks the format from the dialog's *Save as type* list.
- **The app remembers where every document is.** Home lists each one with its folder, and a
  file that was moved or deleted outside the app is marked *File not found*, so you can point
  the app at its new location.
- **File menu:** New (Ctrl+N), Open (Ctrl+O), Import (Ctrl+Shift+O), Save (Ctrl+S),
  Save As (Ctrl+Shift+S), Save version (F5), Export (Ctrl+E) and Settings (Ctrl+,).
- **Right-click menu:** spelling suggestions and *Add to dictionary* for a misspelled word,
  then Cut, Copy, Paste and Select All. With text selected in the document, it also has
  *Delete* and *Delete, keep word credit*.
- **Automatic updates:** the installed app checks for a new version shortly after starting and
  every 4 hours, downloads it in the background, and offers *Restart now*. Otherwise it installs
  the next time you quit. Settings shows the version and has *Check for updates*. Publishing
  updates (and code signing) is explained in [docs/RELEASING.md](docs/RELEASING.md).
- Double-clicking an `.an` file opens it in AuthorsNote (after installing). Documents made before the app was renamed end in `.nwd`; they open the same, and keep their name.
- **Removing documents:** on Home, *Remove from list* takes a document off your list and leaves
  its file where it is (open it again any time with *Open document*). *Delete* moves the file
  to the Recycle Bin. Neither changes your daily word counts.
- Daily word counts, goals and settings are stored in the app's profile folder
  (`%APPDATA%\AuthorsNote`; a folder left by the old name, `nano-writer`, is moved there the first time the new version starts), not in the documents. Use *Export data* in Settings to back them up.

## Supported browsers

The web version needs Chrome 111, Edge 111, Firefox 121, Safari 16.4 or newer. These are the app build's minimums, raised for Firefox because focus mode needs CSS `:has()`. Older browsers aren't supported. Only Edge has been run so far, and *Settings › Your browser* lists the same versions.

Some browsers can delete your work, because the documents live in the browser's storage:

- **DuckDuckGo** should work, since it uses Blink on Windows and Android and WebKit on Mac and iPhone, but it hasn't been tested. Its Fire Button clears site storage unless you [Fireproof](https://duckduckgo.com/duckduckgo-help-pages/privacy/fire-tabs) the site, and a Fire Window deletes its data on closing. DuckDuckGo can also clear data on restart if you've turned that on.
- **Private windows** usually delete their data when they close.

The desktop app keeps documents as files, so none of this applies to it.

A document can be open in only one tab at a time, so two tabs can't overwrite each other's work. In another tab it says it's open elsewhere, and opens there once the first tab closes it. Word counts from every tab add up.

## Backing up and moving your data

How everything is stored, for developers: [docs/DATA-FORMATS.md](docs/DATA-FORMATS.md).

*Settings → Your data* has **Export data** and **Import data**, in both versions.

- **Export data** saves your daily word counts and monthly goals to
  `AuthorsNote data <date>.json`. It doesn't include documents, per-project word counts, or
  preferences such as the week start day.
- **Import data** shows a summary (days added, days raised, days kept, total before and after) and
  asks before changing anything. It merges rather than replaces: **for each day, the larger of the
  two counts is kept**, and the same for each month's goal. Importing the same file twice, or a
  backup of data you already have, never double-counts.
- Because the larger number wins, an import can't *lower* a day's count. If you wrote on the same
  day in both versions, that day ends up with the larger of the two counts, not their sum.

## Pages

- **Home** (`/`): today, this week and this month at a glance, a words-per-day chart for the week (Chart/Table toggle), and links to continue your last file, start a new one, import, export and view metrics. Also lists all your documents.
- **Metrics** (`/metrics`): words per day for the month, with a week view and arrows to page back and forth. Shows total words since a chosen date (defaults to the 1st), the monthly goal (defaults to 50,000), words left, the daily pace you need, best day, streak and average.
- **Write** (`/write/:id`): the editor. It has undo/redo, text styles and headings, fonts and sizes, bold/italic/underline/strikethrough, text color, highlights, links, alignment, lists, quotes, scene breaks, tables and print. The status bar shows the document's word count and today's words. While text is selected, it shows how many words are selected instead ("4 of 1,340 words selected"). The *Format* menu on the toolbar sets the document's layout. *Fanfic format* has no indents and exactly one blank line between paragraphs. *Manuscript format* is the standard for submissions: half-inch first-line indents, double spacing and no blank lines. *Book format* looks like a printed novel: small indents and 1.5 line spacing, with no indent on the first paragraph or after a heading or scene break. Choosing a format removes indents typed as spaces and adds or removes blank lines only where needed, as one undoable step that doesn't change your word count. The format is saved with the document, and Word, OpenDocument and web page exports keep the indents and spacing. *Create custom format…* at the bottom of the menu makes your own, with a name, font and size, first-line indent, line spacing, space between paragraphs, whether to keep a blank line between paragraphs, and whether to leave the paragraph after a heading or scene break unindented. A preview shows the result as you go. Saved formats appear in the Format menu and can be edited or deleted under *Settings › Custom formats*. A document keeps its own copy of the custom format it was given, so it looks the same on another computer and after the saved format changes; choose the format again to update it. Centred and right-aligned paragraphs, like a # scene break, are never indented. Headings, lists, quotes, tables and code blocks are left alone. *Find and replace* (Ctrl+F or the toolbar) highlights every match, with options for whole words and matching case. Whole words is on by default, so renaming Al doesn't change "Also". Replacements keep the original text's formatting, and don't change today's word count. Replace all is one undoable step. A match can't span two paragraphs. The *Text messages* button on the toolbar adds a phone-style conversation; see [Text message conversations](#text-message-conversations). *Focus* in the header (or View › Focus mode, Ctrl+Shift+F) hides everything but the page: the top bar, title bar, toolbar and status bar. A banner says how to leave, and a small info icon in the corner keeps the same text on hover. Esc or the × in the corner leaves, unless the find bar or a dialog is open, in which case Esc closes that first. Find still works inside it, and writing still counts and saves. *Typewriter: on/off* in the corner keeps the line you're writing in the middle of the screen, so the page moves up as you type instead of your cursor sinking to the bottom. Typing and the arrow keys re-centre the line, a click doesn't, and the setting is remembered. In a split, focus mode shows the side you were in, and the other side comes back when you leave. *Sprint* in the status bar starts a word sprint: pick 10 to 60 minutes, or type your own from 1 to 180, and a countdown shows with the words you've written since it began. The count comes from the same credit as today's words, so deleting takes words off and "keep credit" deletions don't, and the words already in the document aren't counted. *Pause* stops the clock and the count, *End* stops it early, and when time runs out it shows the words, the time and your words per minute, with *Again* to go once more. It carries on while you move between pages, shows in the corner of focus mode, and is forgotten if the app is closed or reloaded. The last length you used is remembered. *Side by side* in the header shows a second document next to this one, such as an outline beside the draft. Pick it from the list, which puts documents from the same project first, and choose whether it opens on the left or the right (the choice is remembered). Drag the bar between them to change their widths (or focus it and use the arrow keys; double-click for equal widths), and the widths are remembered. There is one toolbar, find bar and status bar, and they follow whichever side you last clicked or typed in, as do Ctrl+F and the desktop File menu's Save, Save As and Export; the active side has a purple line above its title and is named in the status bar. Each side saves to its own document and both count towards today's words. The × in a side's header closes it. The address keeps both documents (`/write/<left>?with=<right>`), and on a narrow window the two stack.
- **Settings** (`/settings`): Light or Dark theme (until you choose, it follows the system setting), the default save folder (desktop), updates (desktop), data export/import and the week start day.

The brand colour is purple `#a949d6`, defined as `--accent` in `src/styles.css`; small purple text uses the readability-adjusted `--accent-text`. Charts and progress bars use the same purple (`--series-1`).

## Projects

A project groups documents, with its own name, description and monthly goals.

- **Create** one from *Projects* on Home. **Add documents** by dragging them onto a project card, with the
  *Move to project* button on a document's row, or with *New document* or *Import* on the project's page.
- **Metrics:** the project's page shows today's words, this month's words and its goal. On the Metrics page,
  *Show* filters every figure by project, and a goal set while filtered is that project's goal (50,000 by default).
- **Export:** *Export project* on its page saves every document in the chosen format, as a folder named after
  the project or a `.zip` containing that folder. In a browser, folder export needs Chrome or Edge; other
  browsers get the zip.
- **Delete project** offers *keep documents* (they leave the project) or *delete documents too*. Either way,
  your daily word counts are kept.

**How they're stored.** On the desktop a project is a folder (in your default save folder) holding `project.json`
(name, description, goals) and the project's document files. Moving a document in or out moves its file, renaming
the project renames the folder, and a document file copied into the folder appears in the project at the next start.
*Open project* adds an existing project folder. In the browser, projects are stored in localStorage.

**How project word counts work.** The app logs each document's words per day, and a project's figures add up
the logs of its documents, so moving a document moves its history. Words written before this feature existed
have no per-document record, so they appear in the overall counts but in no project. A project's day never shows
below zero, so project figures can add up to slightly more than the overall total on a day with heavy deletions.

## Text message conversations

The *Text messages* button on the toolbar opens a form for a phone-style chat: an optional name for the top (a contact or group), whose phone it is (their messages sit on the right in purple bubbles), and the messages, each with a sender and an optional time. Messages can be added, removed and moved up or down.

- **From text you've written:** select lines like `Reiya: are you there?` first. The form starts with one message per line, and `Name:` becomes the sender. The whole paragraphs are replaced by the chat.
- **Typing in a chat:** type straight into a bubble. Enter starts a new message from the same person, Shift+Enter starts a new line in the same message, and Enter on an empty last message leaves the chat. Home and End go to the start and end of a message, and the up and down arrows move from one message to the next. A tip in the corner explains this whenever the cursor goes into a chat; close it, or tick *Don't show this again* to stop it appearing.
- **Editing:** click a name, a time or the chat's title, or use the toolbar button with the cursor in the chat. *Delete chat* removes it. Every change is one undo step.
- **Word count:** messages count towards your words. Names, times and titles don't. Turning `Name: text` lines into a chat lowers the document's word count by one per name, but never takes words off today's count, since those names were counted when you typed them. Messages you add or change in the same step count in full.
- **Find and replace** and spellcheck work inside messages. Find and replace doesn't change senders' names, which are edited in the form.
- **Exports:** web pages keep the chat as HTML with class names and include the styling below. Word, OpenDocument, Markdown and plain text show each message as a labelled line, like `Reiya: are you there? (11:52 PM)`.

### Posting chats on AO3

AO3 removes inline styles from chapter text, so the chat's look comes from a work skin. Set one up once:

1. In the form, click *Copy AO3 work skin CSS* (or copy it from below).
2. On AO3, go to *Skins › My Work Skins › Create Work Skin*, give it a name, paste the CSS, and submit.
3. When posting, choose that skin under *Select Work Skin*, and paste the chapter's HTML into AO3's HTML editor: export the document as a web page, open the file in a text editor, and copy everything between `<body>` and `</body>`.

Readers who turn off creator styles see each message as `Name: message (time)`.

```css
/* Text message conversations, from AuthorsNote */
.chat { max-width: 26em; margin: 1.5em auto; padding: 0.75em 0.9em; border: 1px solid #d9d9de; border-radius: 1.2em; background: #f7f7f9; font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 0.95em; line-height: 1.35; }
.chat-title { margin: 0 0 0.6em; text-align: center; font-size: 0.85em; font-weight: bold; color: #666; }
.chat-messages { margin: 0; }
.chat-msg { margin: 0.25em 0; text-align: left; text-indent: 0; }
.chat-sent { text-align: right; }
.chat-sender { display: block; margin: 0.4em 0.9em 0.1em; font-size: 0.75em; color: #777; }
.chat-sent .chat-sender { display: none; }
.chat-text { display: inline-block; max-width: 78%; padding: 0.45em 0.8em; border-radius: 1.1em; background: #e6e6eb; color: #111; text-align: left; }
.chat-sent .chat-text { background: #a949d6; color: #fff; }
.chat-time { display: block; margin: 0.1em 0.9em 0; font-size: 0.7em; color: #888; }
.chat-hide { display: none; }
```

## Version history

*Versions* in the editor's header lists the versions of a document, and *Save version* (F5 on the desktop) adds one, with an optional name and note. A name can repeat: the dialog mentions it, and each entry also shows when it was saved, its word count and change, and where the text first changed with an excerpt, so an entry can be recognised without opening it. The search box covers names and notes.

- **Preview** shows a version read-only to the left of the document. Passages can be copied from it into the document.
- **Compare** shows what changed, word by word, between a version and the document or another version, always reading from the older to the newer. Removed words are struck through and added words are underlined and highlighted, and screen readers announce each. A block whose words are the same but whose formatting changed says so. *Next change* and *Previous change* move between them. Moved text shows as removed in one place and added in another. Comparing the document stays up to date while you write, and comparing saves nothing and doesn't affect word counts.
- **Restore** replaces the document's text and format with the version's, as one step that Ctrl+Z undoes. The current text is first kept as a recovery point. A restore changes neither today's word count nor a running sprint, and neither does undoing or redoing it. The title stays as it is.
- **Rename** and **Delete** apply to the versions you saved. A deleted version can't be brought back.

**Recovery points** are versions the app saves by itself, so work can be recovered even if you never saved a version, in a folded section below the saved ones. *Keep* turns one into a saved version. One is saved:

- when you open a document, unless the text is already in its history, which also catches what a crash or a closed browser tab left no time to keep
- when you've stopped changing it for 10 minutes, close it, or close the app
- before a restore or *Replace all*
- before one edit that removes 500 words, or 20% of the document if that's fewer, but at least 100 words

Nothing is saved for text that's already in the document's history, or for an empty document with no history. Older recovery points are thinned each time one is added: all of the last 24 hours stay, up to 20, then the newest of each day until 30 days, then the newest of each week until 12 weeks, then none. Saved versions are never removed for you. *Settings › Version history* shows the space used and can clear every recovery point.

If there's no room for a new version, the document's oldest recovery points are removed until it fits. If it still doesn't, you'll see a message, and the document itself keeps saving.

**How they're stored.** Every version is a full, compressed copy of the document, kept apart from the document itself, so trouble storing versions never stops a document saving. On the desktop they're in a folder beside the file, such as `Chapter 1.an.history`, which appears the first time you open a document that has any text, and which follows the document when the app renames, moves or deletes it, and which is copied by *Save as*. If you move or copy a document file yourself, take that folder along to keep its history. Sending someone just the document file doesn't include your old drafts. The file and its folder share an ID, so a folder left behind by some other document of the same name is never shown, and is renamed rather than overwritten. In the browser, versions are in IndexedDB, which has far more room than localStorage. Like the documents there, they stay in that browser on that device, and clearing the site's data removes them. The app asks the browser to keep this site's data under storage pressure. Chrome and Edge decide by themselves, and new sites are often refused, while Firefox asks you. If it's refused, a warning explains the risk and offers *Try again*. It's amber, turning red once any document reaches 3,000 words, and it comes back each session unless you tick *Don't show this again*. *Settings › Your browser* shows the browser's answer, can try again, and turns the warning back on. Safari can clear a site's data after seven days of browsing without opening it, which the Versions panel mentions there. Deleting a document deletes its versions too.

**For a later move to a server.** `src/lib/versionStore.ts` is the only code that touches IndexedDB or the history folders. Records have global IDs, a `schemaVersion` and an `updatedAt`, snapshots are separate from their records, and a deleted version leaves a small tombstone for 30 days. `dump()` and `load()` turn a whole history into one zip file and back, for moving it. That isn't offered as a feature for writers.

## Project versions

*Save project version* on a project's page marks the whole project, such as when a draft is finished. Each document gets a saved version under the same name, unless one of its saved versions already says exactly the same, and the project version points at them. A document whose file can't be found is left out, and you're told which.

**Restore** first lists what would change, document by document, and you can untick any you want to leave as they are:

- A document that's moved out of the project is restored where it is now, and stays there.
- A document that's been deleted comes back as a new document. When a document in a project version is deleted, the version it needs is copied into the project's records first. Its other versions are still lost.
- A document added since isn't touched.
- A document whose version has been deleted can't be restored. The Versions panel warns about this before you delete one.

What the documents say now is first saved as a project version named *Before restoring "…"*, and if that can't be saved nothing changes. *Undo this restore* restores that, or you can restore it from the list later. A document brought back stays when you undo. A restore changes neither today's word count nor any document's log, just as with a single document.

On the desktop, project versions are in a `project.history` folder inside the project's folder, and in the browser they're in IndexedDB beside the versions. Deleting a project version leaves the documents and their versions alone. Deleting a project and keeping its documents sends the `project.history` folder to the Recycle Bin, and each document keeps its own versions.

## How word counting works

- Each document keeps its last saved word count. On every save (about 0.4 s after you stop typing) the
  *difference* is added to today's total, so typing increases it and deleting decreases it.
  Deleting never takes today's total below zero.
- **Delete, keep word credit:** select text, right-click it and choose *Delete, keep word credit*
  (or press Ctrl+Shift+Backspace). The words leave the document but not today's total.
  Undoing or redoing that deletion doesn't change today's total either.
- Undo and redo give back or take away exactly what the original edit counted. So undoing a
  deletion that hit the zero floor doesn't award free words. The logic is in `src/lib/credit.ts`.
- Importing a file creates a new document and adds its whole word count to today.
- Saving, previewing or restoring a version, and the app saving a recovery point, don't change today's total. See [Version history](#version-history).
- Deleting a document does not remove the words already credited to past days.
- Words are runs of letters and digits, so "don't" and "well-known" each count as one word.

## Import / export

| | Formats |
|---|---|
| Import | `.docx`, `.odt`, `.rtf` (text only), `.md`, `.txt`, `.html` |
| Export | `.docx`, `.odt`, `.html`, `.md`, `.txt` |

The old binary `.doc` format and Apple `.pages` files aren't supported. Save them as `.docx` first.

## Website

`site/` is the project's website: plain HTML and CSS with no build step, so it can be hosted anywhere that serves static files. To preview it, run `npx vite site`. Its screenshots (`site/images/`) are of the browser version with made-up writing, so retake them if the interface changes a lot. The "Try it in your browser" buttons link to `app/`. The `Pages` workflow (`.github/workflows/pages.yml`) publishes `site/` to GitHub Pages on every merge to `main` that touches the site or the app, with the web version built for the `/app/` sub-folder (set `AN_BASE` to build for another one). That copy uses hash URLs (`#/write/…`), as Pages can't fall back to `index.html` for a path it doesn't know. "Download" links to "Download" links to the latest release on GitHub.

## Contributing

AuthorsNote is open source and maintained by one person in spare time. Bug reports and small pull requests are welcome. For anything bigger, such as a new feature or a redesign, please open an issue first so we can agree on it before you spend time on it. Run `npm run typecheck` and `npm test` before sending a pull request. [CONTRIBUTING.md](CONTRIBUTING.md) has the details. To report a security problem privately, see [SECURITY.md](SECURITY.md).

## Licence

AuthorsNote is free software under the [GNU General Public License v3.0](LICENSE): you can use, change and share it, and anyone who shares a changed version has to share its source code under the same licence.

## Third-party licences

Every build writes `third-party-licences.html` next to `index.html`: the name, version, licence and licence text of each open-source package in the app. *Settings › About › View licences* shows it. The list is made from the finished bundle (`build/licences.ts`, a small Vite plugin), so it can't drift from what ships. It also names those packages' own dependencies, because some packages arrive with theirs built in, and in the desktop build it adds the packages the main process loads, such as the updater. Electron and Chromium bring their own notices, `LICENSE.electron.txt` and `LICENSES.chromium.html`, which the installer puts in the app's folder. While developing (`npm run dev`) the page is a stand-in, since there is no bundle to read.

## Testing

| Command | What it does |
|---|---|
| `npm test` | Runs the unit tests once (about a minute) |
| `npm run test:watch` | Re-runs the affected tests as you edit |
| `npm run test:e2e` | Builds the desktop app, then runs the end-to-end tests on it (a few minutes) |
| `npm run test:e2e:hidden` | The same, with the app's windows kept off the screen, so it doesn't take over your desktop |
| `npm run bench` | Times word counting, saving, comparing and matching on a 100,000-word novel |
| `npm run check:bundle` | After a build, checks that the JavaScript loaded at startup is within its size limit |

- **Unit tests** use [Vitest](https://vitest.dev) and [React Testing Library](https://testing-library.com/react).
  Tests for app code sit next to it (`src/lib/store.test.ts`). Component tests act like a user: clicking, typing
  and reading the screen.
- **Desktop file code** is in `electron/files.mjs`, which has no Electron imports, so `test/electron/` tests it
  against real temporary files. `store-files.test.mjs` runs the real store on top of it, which is how the
  races between saves, renames and moves are tested.
- **End-to-end tests** in `e2e/` use Playwright to drive the real Electron app, with a throwaway profile and
  folders. They cover what unit tests can't: menus, windows and real clicks. Native dialogs are replaced with
  fixed answers, so those need a manual check. Each suite prints a line per check, and any app error as `ALERT:`.

`test:e2e` leaves the desktop build in `dist/`. Run `npm run build` afterwards if you need the web build there.

## Code map

For how the parts fit together, with a keystroke followed to the disk, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

- `src/lib/store/`: the app's store, started by `initStore()` in `src/main.tsx`
  - `index.ts`: `initStore()`, desktop startup, catching up with the browser app's other tabs, and `actions`, which puts together the actions below
  - `documents.ts`: storing documents, their desktop files, words credited to them (word-count deltas live here), and the document actions
  - `versions.ts`: saving, listing and restoring versions and project versions
  - `projects.ts`: storing projects, their desktop folders, the project actions, goals and daily counts
  - `compose.ts`: an unfinished composition, kept with the document's version history
  - `history.ts`: where version history is kept, and what happens to it when a document goes
  - `settings.ts`: the settings actions, the colour theme, and the notices about stored data
  - `state.ts`: the state's shape, defaults and subscriptions
  - `persistence.ts`: localStorage, setting aside stored data that can't be read, and asking the browser to keep it
  - `content.ts`: whether the browser's IndexedDB can hold document text, tried as the app starts
  - `fileQueue.ts`: the desktop file queue, save states and saving before closing
- `src/lib/wordcount.ts`: word counting, using the definition of a word in `electron/words.mjs`
- `src/lib/versions.ts`: version history's records, snapshots and how an entry describes itself
- `src/lib/versionStore.ts`: where versions are kept (IndexedDB, or a folder beside the document)
- `src/lib/docStore.ts`: where the browser app keeps each document's text (IndexedDB)
- `src/lib/projectVersions.ts`: what a project version records, and working out what restoring one would do
- `src/components/ProjectVersions.tsx`: the Project versions section of a project's page, and its restore preview
- `src/lib/align.ts`: matches the passages of two drafts for composing, including rewrites, joins, splits and moves, and builds the result of the writer's choices (run in `src/lib/align.worker.ts`)
- `src/lib/compose.ts`: an unfinished composition: its own copies of both drafts, and the choices so far
- `src/pages/Compose.tsx`: the screen for choosing between two drafts, by passage or by scene
- `src/lib/compare.ts`: pairs up the blocks of two versions and compares their words, into one document marked with what differs (run in `src/lib/compare.worker.ts`, drawn by `src/lib/compareView.ts`)
- `src/lib/exporters.ts` / `src/lib/importers.ts`: file conversion
- `src/lib/extensions.ts`: TipTap editor extensions shared by the editor, import and export
- `src/components/WordsChart.tsx`: bar chart with a table view
- `src/pages/`: Home, Metrics, Settings, Write
- `src/components/write/`: parts of the Write page: its header, status bar, the screens shown instead of a document that can't be opened, saving as the writer types (`useAutosave`), recovery points (`useRecoveryPoints`), version history (`useVersionActions`, with `replaceDocument` for restoring and composing), the desktop menus (`useDesktopMenu`), and typewriter scrolling
- `src/lib/desktop.ts`: the desktop API's types, and the document file format
- `src/lib/metricsData.ts`: the word-count backup file format and the "keep the larger number" merge
- `src/lib/projectExport.ts`: exporting a whole project as a folder or zip
- `src/lib/useDocCommands.ts`: new / open / import, shared by buttons and the desktop menu
- `src/lib/docLock.ts`: keeps a document to one browser tab at a time
- `electron/main.mjs`: the desktop app's main process (window, menu, dialogs, file access)
- `electron/navigation.mjs`: which pages the desktop window may show
- `electron/spelling.mjs` and `electron/dictionaries/`: the spelling dictionaries that ship with the desktop app
- `electron/files.mjs`: document and project file operations (plain Node, unit-tested)
- `electron/updates.mjs`: automatic updates (electron-updater)
- `electron-builder.config.cjs`: installer, code signing and update-publishing settings
- `scripts/release.mjs`: `npm run desktop:release`
- `electron/preload.cjs`: the bridge that exposes the main process's API to the app as `window.desktop`

## Notes

Browser storage is tied to one browser, so export regularly as a backup. Document text is in IndexedDB, which can hold far
more than the roughly 5 MB of localStorage, where the list of documents and the word counts are. A browser that won't
allow IndexedDB (some private windows) keeps the text in localStorage instead. If storage fills up, a red banner appears.
