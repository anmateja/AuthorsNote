# NaNo Writer

A NaNoWriMo writing app: a word processor that tracks how many words you write each day.
Built with Vite, React and TypeScript. Everything is stored in your browser's localStorage, so no server is needed.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5173. `npm run build` produces a static site in `dist/`.

## Pages

- **Home** (`/`): today, this week and this month at a glance, a words-per-day chart for the week (Chart/Table toggle), and links to continue your last file, start a new one, import, export and view metrics. Also lists all your documents.
- **Metrics** (`/metrics`): words per day for the month, with a week view and arrows to page back and forth. Shows total words since a chosen date (defaults to the 1st), the monthly goal (defaults to 50,000), words left, the daily pace you need, best day, streak and average.
- **Write** (`/write/:id`): the editor. It has undo/redo, text styles and headings, fonts and sizes, bold/italic/underline/strikethrough, text color, highlights, links, alignment, lists, quotes, scene breaks, tables and print. The status bar shows the document's word count and today's words.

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
- Deleting a document does not remove the words already credited to past days.
- Words are runs of letters and digits, so "don't" and "well-known" each count as one word.

## Import / export

| | Formats |
|---|---|
| Import | `.docx`, `.odt`, `.rtf` (text only), `.md`, `.txt`, `.html` |
| Export | `.docx`, `.odt`, `.html`, `.md`, `.txt` |

The old binary `.doc` format and Apple `.pages` files aren't supported. Save them as `.docx` first.

## Code map

- `src/lib/store.ts`: app state, localStorage persistence and all the actions (word-count deltas live here)
- `src/lib/wordcount.ts`: word counting
- `src/lib/exporters.ts` / `src/lib/importers.ts`: file conversion
- `src/lib/extensions.ts`: TipTap editor extensions shared by the editor, import and export
- `src/components/WordsChart.tsx`: bar chart with a table view
- `src/pages/`: Home, Metrics, Write

## Notes

localStorage usually holds about 5 MB per site, which is several full-length novels, but it's tied to one browser.
Export regularly as a backup. If storage fills up, a red banner appears.
