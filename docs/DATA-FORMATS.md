# Data formats

Everything AuthorsNote stores about a writer's work, where it lives, and the rules for changing it.

Stored data outlives any version of the app. A writer's files and browser data can be a year older than the copy of the app that opens them, or, if they've gone back to an older copy, newer. Read this before changing anything that is saved.

The app is written so that old data always opens and newer data is never damaged:

- **Older data opens.** Anything missing from a stored record gets a default when it's read.
- **Newer data is refused, not overwritten.** A file or record with a format version this copy doesn't know is not opened, and never written over. The writer is told to update the app.
- **Unreadable data is set aside, not replaced.** A document that can't be read shows an "unreadable" screen and its file is never written. Browser data that fails to parse is copied to an `authorsnote:corrupt:` key first.

## Where things are

| What | Browser app | Desktop app |
| --- | --- | --- |
| Document text | IndexedDB, `authorsnote-documents` (or in `authorsnote:doc:<id>` where the browser has no IndexedDB, or for a document not moved yet) | A `.an` file (`.nwd` if it was made before the rename) |
| Document list entry | `authorsnote:doc:<id>` in localStorage, without the text | `authorsnote:doc:<id>` in localStorage, without the text |
| Projects | `authorsnote:project:<id>` in localStorage | A folder with `project.json`, and its document files |
| Word counts and settings | localStorage | localStorage |
| Version history | IndexedDB | A `.history` folder beside each document file |
| Project versions | IndexedDB | A `project.history` folder inside the project folder |
| Unfinished compositions | IndexedDB | Inside the document's `.history` folder |

On the desktop, localStorage lives in the app's data folder, `%APPDATA%\AuthorsNote` (see "Names, and the old names that still open").

All times are UTC milliseconds since 1970, like `Date.now()`.

## Names, and the old names that still open

The app used to be called NaNo Writer, and data saved then used its names. Everything new is written with AuthorsNote's names, and **everything saved under an old name is still read**, so no writer's work stops opening. Nothing old is rewritten behind the writer's back.

| Old name | New name | What the app does with the old one |
| --- | --- | --- |
| `.nwd` files | `.an` | A `.nwd` document keeps its name and extension, including when it's renamed or moved. Only new documents are `.an`. Both open, show in project folders, and are accepted wherever a document path is. |
| `"nanowriter"`, the `format` of a document file | `"authorsnote"` | Read. A file is written with the new name the next time it's saved. |
| `"nanowriter-project"`, in `project.json` | `"authorsnote-project"` | Read. Written new when the project is saved. |
| `"nanowriter-data"`, in an exported data file | `"authorsnote-data"` | Read. |
| localStorage keys starting `nanowriter:` | `authorsnote:` | Moved at startup: each is copied, read back and checked, and only then is its old key removed (`moveLegacyKeys` in `src/lib/store/persistence.ts`). One that can't be moved stays where it is, and the writer is told. |
| `%APPDATA%\nano-writer`, the desktop data folder | `%APPDATA%\AuthorsNote` | Moved to the new name at startup (`electron/userData.mjs`), and marked with a `.authorsnote-data-folder` file once it is the one in use. An unmarked AuthorsNote folder that is already there (Electron makes one) is set aside as `AuthorsNote.old-<time>`, never deleted. If the move can't be done (the old app is still running), the old folder is used as it is until a later start can move it. |
| `Documents\NaNo Writer`, the default documents folder | `Documents\AuthorsNote` | An existing old folder keeps being used, as its documents are found by their saved paths. |

The old names must stay readable for as long as writers may have old data. Removing a reader is a format change: see "Changing a format" below.

Because the format names changed, an old copy of the app can't open a file saved by a new one ("This isn't an AuthorsNote document"). The format `version` didn't change.

These names are in saved data and can't be renamed without the same care:

| Name | Where it appears |
| --- | --- |
| `authorsnote` | `format` in a document file |
| `authorsnote-project` | `format` in `project.json` |
| `authorsnote-data` | `format` in an exported data file (Export data) |
| `.an`, and `.nwd` for older documents | The document file extensions |
| `authorsnote:` | The start of every localStorage key |
| `authorsnote-versions` | The IndexedDB database |
| `authorsnote-history` | `format` in a document's history index |
| `authorsnote-project-history` | `format` in a project's history index |
| `authorsnote-history-dump` | `format` in a history dump (see "Unused: the history dump") |
| `authorsnote-doc:<id>` | The Web Lock that gives one browser tab a document |
| `project.json`, `project.history`, `index.json`, `<name>.an.history` | File and folder names on disk (`<name>.nwd.history` for an older document) |

`authorsnote:keepCredit`, `authorsnote:restore` and `authorsnote:chat-edit` are never stored: they're editor transaction labels (`src/lib/credit.ts`) and an in-page event (`src/lib/chat.ts`). They can be renamed freely. So can the app name, the installer and the repository.

## Document content

The text of a document is a TipTap (ProseMirror) JSON tree: `{ "type": "doc", "content": [...] }`. It's the same tree in every place a document is kept: a document file, a browser record, a version snapshot, a composition.

The node and mark types are those of `baseExtensions` in `src/lib/extensions.ts`: TipTap's StarterKit (paragraphs, headings, lists, quotes, code, links, bold and so on), tables, text colour, highlight, font family and size, text alignment, and AuthorsNote's own `chat` and `chatMessage` nodes for text message conversations.

Removing or renaming any of these types makes existing documents unreadable. The editor rejects a tree that doesn't fit its schema (`src/lib/contentCheck.ts`), and the document then shows as unreadable instead of opening empty. Adding a type is safe for old data, but older copies of the app can't open a document that uses it.

Word counts are never part of the text. `wordCount` beside it is only a cache, and the real count comes from the text (`src/lib/wordcount.ts`). Changing how words are counted changes writers' credited totals, so don't.

## Desktop: the document file

One document per file, ending in `.an` (or `.nwd`, for documents made before the rename). Plain JSON, written by `serializeDoc` and read by `parseDoc` in `src/lib/desktop.ts`.

| Field | Type | Notes |
| --- | --- | --- |
| `format` | `"authorsnote"` | Required, and `"nanowriter"` from before the rename is read too. A file without it isn't a document. |
| `version` | number | The format version, currently 1. A newer one is refused. |
| `title` | string | Defaults to "Untitled document". |
| `content` | document content | Required, and its top node must be `doc`. |
| `wordCount` | number | A cache. Defaults to 0. |
| `createdAt`, `updatedAt` | number | Default to now. |
| `historyId` | string, optional | Ties the file to its history folder. Added when its first version is saved. |
| `sceneMarker` | string, optional | The line that marks a scene break, for composing. |

The writer's other document details (`id`, `projectId`, `filePath`, whether the name follows the title) are not in the file. They're in the localStorage list entry, and the project is whatever folder the file is in.

Files are written by `writeAtomic` in `electron/files.mjs`: to a temporary file, then renamed over the original, one write at a time per file. A crash during a save leaves the old file intact.

## Desktop: `project.json`

A project is a folder. `project.json` in it holds, pretty-printed:

| Field | Type | Notes |
| --- | --- | --- |
| `format` | `"authorsnote-project"` | Required, and `"nanowriter-project"` is read too. |
| `version` | number | Currently 1. A newer one is refused. |
| `id` | string | Required. Stays the same through renames and moves. |
| `name`, `description` | string | |
| `goals` | object | Word goal per month, keyed `"YYYY-MM"`. |
| `createdAt` | number | |

The folder's document files (`.an` and `.nwd`) are the project's documents. A folder with a `project.json` is a project, and nothing else is checked. `project.json` can be deleted to turn a project back into plain files.

## Desktop: history folders

A document `Chapter 1.an` keeps its versions in `Chapter 1.an.history`, beside it (`Chapter 1.nwd.history` for an older document, whose name doesn't change). It moves and is copied with the document (`carryHistory`, `copyHistoryDir` in `electron/files.mjs`), and `historyId` in the document file is what ties them together, so a leftover folder of the same name is never taken for this document's.

| File | What it is |
| --- | --- |
| `index.json` | The records of every version (see below), pretty-printed. |
| `<version id>.json.gz` | One version's snapshot. |
| `compose-sources-<historyId>.json.gz` | An unfinished composition's two drafts. |
| `compose-work-<historyId>.json.gz` | The writer's choices so far in it. |

`index.json`:

```json
{
  "format": "authorsnote-history",
  "schemaVersion": 1,
  "historyId": "…",
  "versions": [ { "…": "one VersionMeta each" } ]
}
```

An index whose `historyId` doesn't match the document's is treated as belonging to someone else's folder: it's set aside (renamed `….old-<random>`), never used or overwritten.

### A version record (`VersionMeta`)

Defined in `src/lib/versions.ts`.

| Field | Type | Notes |
| --- | --- | --- |
| `schemaVersion` | number | See "Version records" below. |
| `id` | string | Matches `^[a-z0-9-]{1,64}$`, because it becomes a file name. |
| `historyId` | string | The document's history. |
| `kind` | `"saved"` or `"recovery"` | Named by the writer, or saved by the app before a risky change. |
| `name`, `note` | string | A recovery point's name says why it was saved. |
| `title` | string | The document's title at the time. |
| `wordCount` | number | |
| `wordDelta` | number or null | Change since the previous entry. |
| `location`, `excerpt`, `excerptRemoved` | | Describe the first change, for the list. |
| `bytes` | number, optional | Size of the compressed snapshot. |
| `contentHash` | string, optional | SHA-256 of the text, so duplicates can be found without opening snapshots. |
| `createdAt`, `updatedAt` | number | |
| `deletedAt` | number, optional | Set once deleted: its snapshot is gone and only this record (a tombstone) remains. |

### A snapshot

A snapshot is gzipped JSON: `{ "schemaVersion": 1, "title": "…", "content": { …document content… } }`. It's always a full copy of the document, never a difference from another version, so one damaged snapshot can't affect any other.

## Desktop: project versions

A project's versions live in a `project.history` folder inside the project folder. It has an `index.json` with `format` `"authorsnote-project-history"`, a `schemaVersion` and a `versions` list. For any version of a deleted document that a project version still needs, it also keeps a copy, as `<version id>.json.gz` (in the browser this is the `kept-<projectId>-<versionId>` entry in IndexedDB).

A project version (`ProjectVersion` in `src/lib/projectVersions.ts`) holds `id`, `projectId`, `name`, `note`, `createdAt`, `updatedAt`, `entries` (for each document: `historyId`, `versionId`, `title`, `wordCount`), `skipped` (documents whose files couldn't be found), `beforeRestore` and `deletedAt`. It points at the documents' own versions rather than copying them.

## Browser: localStorage

Every key starts with `authorsnote:`. (Before the rename it was `nanowriter:`; see above.) All values are JSON.

| Key | Holds |
| --- | --- |
| `authorsnote:doc:<id>` | A document: `id`, `title`, `wordCount`, `createdAt`, `updatedAt`, and optionally `projectId`, `sceneMarker`, `historyId`. `content` is here too only in a document not moved to IndexedDB (see below). In the browser's IndexedDB `contentStore` is `"idb"`. On the desktop `content` is left out, and `filePath` and `autoNamed` are added. |
| `authorsnote:project:<id>` | A project: `id`, `name`, `description`, `goals`, `createdAt`, and on the desktop `dirPath`. |
| `authorsnote:daily` | Net words credited per day: `{ "YYYY-MM-DD": number }`. |
| `authorsnote:doclog` | Words credited per document per day: `{ <docId>: { projectId, days: { "YYYY-MM-DD": number } } }`. This is what project metrics add up. |
| `authorsnote:settings` | The settings (below). |
| `authorsnote:corrupt:<time>:<original key>` | Stored data that couldn't be read, moved aside so nothing overwrites it. |

`status` and `unreadable` on a document are about the file on disk, so they're never stored.

**Settings** (`Settings` in `src/lib/store/state.ts`): `goals`, `countSince`, `lastEditedId`, `weekStartsOn`, `defaultSaveDir`, `lastDir`, `theme`, `customFormats`, `chatTipHidden`, `storageWarningHidden`, `splitRatio`, `splitSide`, `typewriterMode`, `sprintMinutes` and `spellLanguage`. Each is checked and defaulted on load (`loadSettings`), so a missing or out-of-range value is repaired, not an error. A custom format is checked field by field against the limits in `src/lib/customFormat.ts`.

A browser's localStorage is about 5 MB, which is why document text is in IndexedDB. A document stored the old way, with `content` in its entry, is moved at startup: the text is put in IndexedDB, read back and compared, and only then does the entry lose its `content` and gain `contentStore: "idb"`. An older version of the app can't read an entry without its `content` and sets it aside, so don't go back to one after documents have moved.

## Browser: IndexedDB, documents

Database `authorsnote-documents`, version 1, made by `src/lib/docStore.ts`. One object store, `content`, holds each document's text (the editor's JSON) under the document's `id`. The list entry in localStorage says which documents have text here. A key that starts with a NUL character is the app's own test that the store works, and is removed at once.

## Browser: IndexedDB, versions

Database `authorsnote-versions`, currently at database version 2. `src/lib/versionStore.ts` creates it.

| Object store | Key | Holds |
| --- | --- | --- |
| `versionMeta` | `id` | `VersionMeta` records, with an index `byHistory` on `historyId` |
| `versionBlobs` | The record's id, or a name below | Gzipped snapshots, and other gzipped data |
| `projectVersions` | `id` | `ProjectVersion` records, with an index `byProject` on `projectId` |

Names in `versionBlobs` other than a version's own id: `compose-sources-<historyId>`, `compose-work-<historyId>` and `kept-<projectId>-<versionId>`.

The database version changes only when a store or index is added, in the `onupgradeneeded` handler, which creates what an older database lacks. Never remove or change a store in place.

## Compositions

An unfinished composition is kept in two gzipped parts (`src/lib/compose.ts`), so saving one choice rewrites only the small one.

- **sources**: `{ schemaVersion, base: { label, content }, other: { label, content }, startedAt, docUpdatedAt }`. Its own copies of both drafts, so nothing can change under it.
- **work**: `{ choices, corrections, view }`: what the writer has decided so far.

Reading `work` repairs anything missing. Reading `sources` fails with a message if it isn't readable or comes from a newer app.

## Exported data file

Export data writes, and Import data reads, a metrics backup (`src/lib/metricsData.ts`): `{ "format": "authorsnote-data", "version": 1, "exportedAt": ISO date, "daily": { "YYYY-MM-DD": number }, "goals": { "YYYY-MM": number } }`. Days with no words are left out. Reading skips entries that aren't valid and counts them. This is the only format whose reader accepts a single version: anything other than `1` is refused. A file whose format is the old `nanowriter-data` is read too.

Documents aren't in it. They move as document files, or as an export.

## Unused: the history dump

`versionStore.ts` can write and read a history as one zip (`history.json` with `format` `"authorsnote-history-dump"`, plus a `<id>.json.gz` per live version). Only tests use it. It's there for a possible future sync. Keep its format as it is unless sync is dropped, in which case it can be removed.

## Changing a format

### The rules

1. **Prefer adding an optional field.** Old records without it must still work, by giving it a default on reading. Old copies of the app ignore fields they don't know. This needs no version change. `contentHash` and `historyId` were added this way.
2. **Never change what an existing field means, or remove one.** Add a new field and stop using the old one.
3. **Raise the version only when old copies of the app would misread the data.** A new required field, a changed meaning, or a new structure all count. Then:
   - Raise the constant (`DOC_VERSION` and `PROJECT_VERSION` in `src/lib/desktop.ts`, `VERSION_SCHEMA` in `src/lib/versions.ts`, `version` in `metricsData.ts`).
   - Write the new version, and keep reading every older one, upgrading it on the way in.
   - Old copies then refuse the new data with "saved by a newer copy of AuthorsNote", rather than damaging it.
4. **Never write over something you can't read or don't understand.** Set it aside, or leave it alone, and tell the writer.
5. **Never delete the old copy first.** When moving data to a new place, write the new copy, read it back, check it, and only then remove the old one.
6. **Test it.** Each format has a test that reads a record from an older or newer version, and one that checks damaged data is set aside. Add the same for the change. `test/faults.ts` makes it easy to break storage on purpose.

### Checklist for a new stored field

- Add it to the type, as optional unless there's a real reason.
- Give it a default where it's read (`parseDoc`, `loadSettings`, `readProjectEntry` and so on).
- Decide where it's stored: in the file, or only in the localStorage list entry.
- Leave out anything that's about the current session, such as `status`.
- Add it to the table in this file.
- If a restore, copy or move of a document or project has to carry it, check each of those paths.
