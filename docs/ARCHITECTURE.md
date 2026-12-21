# Architecture

How AuthorsNote fits together, for someone about to change it. For what is stored on disk and in the browser, see [DATA-FORMATS.md](DATA-FORMATS.md). For how to build, test and release, see [CONTRIBUTING.md](../CONTRIBUTING.md) and [RELEASING.md](RELEASING.md).

## The shape of it

AuthorsNote is one React app that runs two ways from the same code:

- **In a browser.** A static site. Everything is stored in the browser: each document's text and the version history in IndexedDB, and the document list and word counts in localStorage.
- **As a Windows desktop app.** The same app inside Electron. Each document is its own file on disk, and the app reaches the disk through a small file API.

The code asks one question to tell them apart: is `window.desktop` there? `src/lib/desktop.ts` exports `desktop` (the file API, or `undefined` in a browser) and `isDesktop`. Nothing else is different, so a change to a page, the editor or the store works in both. That's a rule of the project: if you add a feature, check it in both.

```mermaid
flowchart LR
  subgraph Page["The page (React, in the browser or in Electron's window)"]
    UI["Pages and components"] --> Store["Store: state and actions"]
    UI --> Editor["TipTap editor"]
    Store --> LS["localStorage"]
    Store --> IDB["IndexedDB (document text, versions)"]
    Store -. "desktop only" .-> API["window.desktop"]
  end
  subgraph Main["Electron main process"]
    Handlers["IPC handlers (main.mjs)"] --> Files["File operations (files.mjs)"]
    Files --> Disk[("Documents, projects, history folders")]
  end
  API -- "preload.cjs, IPC" --> Handlers
```

## Folders

| Folder | What's in it |
| --- | --- |
| `src/pages/` | One file per screen: Home, Write, Project, Metrics, Settings, Compose. Write and Compose are the large ones. |
| `src/components/` | Pieces shared by the pages. `src/components/write/` holds the parts of the Write page: its header, status bar, and the hooks for saving, recovery points, version actions, typewriter scrolling and the desktop menu. |
| `src/lib/` | Everything that isn't drawn: the store, the word counting and credit rules, version history, comparing and composing drafts, importers and exporters, formats, dates. Most of the app's logic, and most of its tests. |
| `src/lib/store/` | The store, split by job (see below). |
| `electron/` | The desktop app's main process. Plain JavaScript, type-checked from its JSDoc comments. |
| `test/`, `e2e/` | Helpers and Node-side tests, and the end-to-end tests that drive the real desktop app. Unit tests sit beside the code they test. |
| `site/` | The one-page website. Plain HTML and CSS, no build step, unrelated to the app's code. |
| `build/` | Build-time scripts, such as the third-party licences page. |

## The page

`src/main.tsx` calls `initStore()`, then draws `App`. `App.tsx` has the routes and the layout. Home is loaded with the app, and the other pages are loaded when first visited (`React.lazy`), to keep the first load small. The desktop app uses hash URLs (`#/write/123`), because it loads `index.html` from disk. The browser app uses ordinary ones.

The editor is [TipTap](https://tiptap.dev) over ProseMirror. `src/lib/extensions.ts` defines the one set of node and mark types that the editor, the importers and the HTML exporter all share. Adding or removing a type changes what documents can hold, so read "Document content" in DATA-FORMATS.md first.

## The store

The store holds the app's state and the actions that change it. It's in `src/lib/store/`, one module per job:

| Module | Job |
| --- | --- |
| `state.ts` | The shape of the state, its defaults, `setState`, and `useAppStore(selector)` for components. Reads and writes nothing. |
| `persistence.ts` | Reading and writing localStorage. Checks what it reads, and sets aside anything it can't understand. |
| `content.ts` | Whether the browser's IndexedDB document store works. Tried once at startup with something small. |
| `fileQueue.ts` | The save queue (desktop files, browser IndexedDB), each document's save state, and `saveEverything()`. |
| `documents.ts` | Creating, opening, saving, renaming and deleting documents, and crediting words. |
| `versions.ts` | Saved versions, recovery points, restoring, and project versions. |
| `history.ts` | Which version store is in use (IndexedDB or the desktop sidecar folders). |
| `projects.ts`, `compose.ts`, `settings.ts` | Their own actions. |
| `index.ts` | Starts the store (`initStore`) and puts the actions together into one `actions` object. |

**State flows one way.** A component calls `actions.something()`. The action changes the state with `setState`, which tells every subscriber, and writes to storage. Components read the state with `useAppStore(selector)`, and re-draw only when their selected piece changes. State objects are immutable, so a selector that picks a slice gets the same reference until that slice really changes.

**Nothing happens on import.** The store starts empty, and `initStore()` (called once from `main.tsx`) reads storage, applies the theme, and then either reads the desktop files or starts listening for other browser tabs. Tests use `test/freshStore.ts` to get a clean, started store.

Small pieces of state that aren't the app's main state (the word sprint, the update status, the editor's live word count) use `createStore` (`src/lib/createStore.ts`), the same idea on a smaller scale.

## Two storage paths

Where a document's text goes depends on the platform. Everything above storage is the same.

- **Browser.** The text is in IndexedDB (`src/lib/docStore.ts`) and the list entry, without the text, in `authorsnote:doc:<id>` in localStorage, marked `contentStore: 'idb'`. `putDoc` puts a save on the same queue as the desktop's. The queued task writes the text first and the list entry after it, so an entry never points at nothing. At startup these documents are `loading` until `initBrowser` has read their text, as on the desktop. If IndexedDB doesn't work (some private windows), new documents keep their whole record in localStorage, written by `putDoc` synchronously as the app always did, and a document whose text is already in IndexedDB is marked unreadable, never shown empty.
- **Moving from localStorage.** A document stored the old way, with its text in localStorage, is moved at startup (`migrateToIndexedDb`). The text is put in IndexedDB and read back, and only if it matches does the entry lose its text. If it can't be stored, or the writer typed meanwhile, nothing is removed: it's tried again, or at the next start.
- **Desktop.** `putDoc` writes only the list entry to localStorage (no text), and `scheduleFileSave` puts a file write on the **file queue**. The text is in the document's file.

### The file queue

Desktop file operations run one at a time, in order, across all documents and projects (`enqueueFileTask` in `fileQueue.ts`). That's deliberate: renaming or moving a project changes many files' paths at once, and nothing may race it. The cost is that one slow operation holds up the rest.

A save puts at most one write per document in the queue, and writes the document as it is when the write runs, so a burst of edits becomes one write of the latest text. Each document has a save state, `saved`, `saving` or `failed`, set from what really happened, and the status label reads it. The window's close handler waits for the queue to empty and for all editors to flush (`saveEverything`), and asks the writer if anything couldn't be saved.

The main process adds a second, per-file queue, and writes by temp file and rename (`writeAtomic` in `electron/files.mjs`), so a crash mid-save can't leave half a document.

## One keystroke, to the disk

What happens when the writer types a letter, on the desktop:

```mermaid
sequenceDiagram
  participant E as TipTap editor
  participant A as useAutosave
  participant S as Store
  participant Q as File queue
  participant M as Main process
  participant D as Disk
  E->>A: transaction (track)
  Note over A: CreditTracker works out the words earned.<br/>Live count updates the status bar only.
  E->>A: update (edited)
  Note over A: Starts or restarts a 400 ms timer.
  A->>S: actions.saveContent(text, count, credit)
  S->>S: add credit to today and the document's log (localStorage)
  S->>S: putDoc: update state, write the list entry
  S->>Q: scheduleFileSave (state becomes "saving")
  Q->>M: desktop.writeDoc(path, JSON) over IPC
  M->>D: temp file, then rename over the document
  D-->>Q: done
  Q->>S: save state becomes "saved" (or "failed", with a message)
```

Step by step (`src/components/write/useAutosave.ts`, `src/lib/store/documents.ts`):

1. **The editor changes.** Each ProseMirror transaction goes to `track`. `CreditTracker` (`src/lib/credit.ts`) works out how many words the change earned or lost, following undo and redo, and the live count store updates, which only the status bar reads. This is why typing doesn't redraw the whole editor page.
2. **The save timer.** `edited` starts a 400 ms timer, restarted by each change. Typing continuously doesn't save until a pause. The timer also fires early when the writer navigates away, closes the window, or something else asks to save now (`flush`).
3. **Into the store.** `flush` calls `actions.saveContent` with the document's JSON, its word count and the credit earned since the last save. A loss can't take today's total below zero. Today's total (`authorsnote:daily`) and the document's log (`authorsnote:doclog`) are updated from what's in storage, not from memory, because another tab may have added to them.
4. **Stored.** `putDoc` updates the in-memory state, so the interface changes at once, and writes. On the desktop that's the list entry to localStorage, and a file save is put on the queue. In a browser the save is put on the queue (the text to IndexedDB, then the list entry), unless IndexedDB isn't there, when the whole document goes to localStorage at once.
5. **The write.** The queued task calls `window.desktop.writeDoc`. `preload.cjs` sends it over IPC, `main.mjs` checks the path is a document path and calls `writeAtomic`, which writes a temporary file beside the document and renames it into place, retrying briefly if Windows (antivirus, say) is holding the file.
6. **The result.** The save state becomes `saved`, or `failed` with the reason, which shows in the status label and in a banner. A failed save is tried again by `saveEverything` before the window closes.

In a browser, step 5 is a write to IndexedDB, not a file, and the save states mean the same. A browser without IndexedDB has no steps 5 and 6: the localStorage write in step 4 is the whole save, and its success or failure sets the state at once. The browser also asks before a tab closes while a save hasn't finished.

## The desktop file API

The page never touches the disk. It calls `window.desktop`, which `electron/preload.cjs` builds. The preload is a sandboxed script, so it can only expose a fixed list of calls, each a thin wrapper around `ipcRenderer.invoke(channel, …)`.

The same call is named in three places, and they have to agree:

| Place | What it holds |
| --- | --- |
| `src/lib/desktop.ts` | The `DesktopApi` type, which the page is written against |
| `electron/preload.cjs` | The list of calls the page can make |
| `electron/main.mjs` | One `handle(channel, fn)` per call |

Two checks keep them in step. Each `handle` is type-checked against `DesktopApi`, so a handler whose arguments or result differ from what the page expects fails `npm run typecheck`. And `test/electron/ipc-contract.test.mjs` checks that the three lists name the same calls.

**To add a call:** add it to `DesktopApi`, add `name: call('name')` to the preload, and add `handle('name', …)` in `registerIpc`. If it touches files, put the code in `electron/files.mjs`, which has no Electron imports, so it can be tested against real temporary folders.

The main process also keeps the window safe: sandbox on, context isolation on, and the window may only ever show the app's own page (`electron/navigation.mjs`), because every page it shows gets the file API. Paths from the page are checked before use (`assertDocPath`, `assertProjectDir`, and version IDs, which become file names, are checked against a pattern).

Other main-process jobs: the menu, the "save before closing" handshake with the page, the spell-check dictionaries (`spelling.mjs`), automatic updates (`updates.mjs`), and choosing the data folder (`userData.mjs`).

## Words and credit

Word credit is the point of the app, so it's kept in one place and tested hardest.

- `src/lib/wordcount.ts` counts words, in a document's JSON and in a ProseMirror node. It caches each top-level block's count in a `WeakMap`, so only edited blocks are recounted. The same word pattern is shared with the main process (`electron/words.mjs`).
- `src/lib/credit.ts` has `CreditTracker`, which watches each transaction and works out the credit, and the commands for deleting while keeping the credit. It follows ProseMirror's undo and redo stacks by their depth, so undoing something takes its credit back.
- Credit is added to today's total and to the document's own log when a save happens (`saveContent`), and the daily total never goes below zero.

Changing how words are counted, or how credit is given, changes the totals people have already earned. [CONTRIBUTING.md](../CONTRIBUTING.md) asks for the most careful review of any change here. The tests include random sequences of edits, undos and redos (`src/lib/credit.random.test.ts`).

## Version history

Two kinds of record, in `src/lib/versions.ts`: **saved versions** the writer names, and **recovery points** the app saves before a risky change (opening, a pause in writing, closing, replace all, a large deletion). Both are a small record plus a separate gzipped snapshot, always a full copy of the document, so one damaged snapshot can't affect another. Why full copies: a damaged or missing version should never take later ones with it. Don't "optimise" this into differences.

`versionStore.ts` has two stores behind one interface, `VersionStore`: IndexedDB in the browser, and a folder beside each document on the desktop (`createDesktopStore`, through the same file API and queue). `store/history.ts` picks which. Project versions mark every document in a project at once; they point at each document's own versions instead of copying them.

Comparing two versions (`compare.ts`) and matching passages between drafts for composing (`align.ts`) run in Web Workers (`*.worker.ts`), with a fallback to the main thread where a worker can't start, so a long document doesn't freeze the page.

## Two tabs, and two copies of the app

- **Browser tabs.** Each tab has its own copy of the state, so two tabs editing one document would overwrite each other. `src/lib/docLock.ts` uses a Web Lock per document (`authorsnote-doc:<id>`): the second tab shows a notice instead of an editor, and gets the document when the first closes it. Other changes (daily counts, other documents, settings) reach other tabs through `storage` events.
- **Desktop.** The app allows only one instance (`requestSingleInstanceLock`). Opening a second document file hands its path to the running one.

## Import and export

- **Import** (`importers.ts`): `.docx` (through mammoth), `.odt`, `.rtf`, Markdown (through marked), HTML and plain text, all turned into HTML and then into the editor's JSON through the shared extensions. Old `.doc` and Pages files are refused with a message that says how to convert them.
- **Export** (`exporters.ts`): `.docx` (built with the `docx` library), `.odt`, HTML, Markdown and plain text, and projects as a folder or zip (`projectExport.ts`, JSZip). Formats (`docFormats.ts`, `customFormat.ts`) describe a document's layout: indent, spacing, font. Text message conversations export as plain lines in `.docx` and as classes for an AO3 work skin in HTML.

## Tests

| Kind | Where | How to run |
| --- | --- | --- |
| Unit and component tests | Beside the code, `src/**/*.test.ts(x)`, and `test/` | `npm test` |
| Electron file code | `test/electron/`, in Node, against real temporary folders | `npm test` |
| Failure injection | `test/faults.ts`: breaks storage, writes and other tabs on purpose | Used by unit tests |
| End to end | `e2e/`: drives the real desktop app with Playwright | `npm run test:e2e`, or `test:e2e:hidden` to keep the windows off the screen |
| Benchmarks | `test/bench/` | `npm run bench` |

The unit tests need Node's built-in localStorage turned off (`--no-experimental-webstorage`, set in `vitest.config.ts`) so that jsdom's is used. `npm run typecheck` checks both the app and the Electron code, `npm run lint` runs oxlint with the React Hooks rules, and `npm run check:bundle` keeps the first load under its size limit. All of them run on GitHub for every pull request. The end-to-end tests run there after each merge, and nightly.

## Things that look odd, on purpose

- **Package names, `nanowriter` in old data.** The app was once called NaNo Writer. Old names are still read and new ones written, as listed in [DATA-FORMATS.md](DATA-FORMATS.md).
- **Runtime libraries are `devDependencies`.** Vite bundles React, TipTap and the rest into the build. Only what the desktop main process loads at run time goes in `dependencies`, because those are what the installer packages. See Dependencies in [CONTRIBUTING.md](../CONTRIBUTING.md).
- **One file queue.** Slower than letting documents save in parallel, and safer. See "The file queue".
- **Full-copy versions.** See "Version history".
- **The store calls actions through `actions`**, not directly, so that a test that replaces one action (to make it fail) affects the actions that use it.
- **No server.** Documents and word counts never leave the writer's computer. The desktop app contacts GitHub only to check for updates.
