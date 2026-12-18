import type { JSONContent } from '@tiptap/core';
import { toDayKey } from './dates';

/**
 * Version history: named versions the writer saves, and recovery points the app
 * saves before a risky change. This file is the plain logic shared by both
 * platforms. versionStore.ts keeps the records, and the store's actions use both.
 *
 * Every record is a small JSON description (VersionMeta) plus one separate
 * gzip-compressed snapshot, always a full copy of the document, so that one
 * damaged record can't take later versions with it.
 */

/** The format of VersionMeta and Snapshot. Raise it if either changes, and migrate older records on reading. */
export const VERSION_SCHEMA = 1;

/** How long a deleted version's tombstone is kept, so a later sync can pass the deletion on. */
export const TOMBSTONE_MS = 30 * 24 * 60 * 60 * 1000;

/** IDs become file names on the desktop, so only these characters are allowed. Matches electron/files.mjs. */
export const VERSION_ID = /^[a-z0-9-]{1,64}$/;

export type VersionKind = 'saved' | 'recovery';

/** A recovery point is saved once the writer has paused for this long after a change. */
export const IDLE_MS = 10 * 60 * 1000;

/** Why the app saved a recovery point. These are shown to the writer as its name. */
export const RECOVERY_REASONS = {
  opened: 'When you opened this document',
  idle: 'When you stopped writing',
  closed: 'When you closed this document',
  replaceAll: 'Before Replace all',
  deletion: 'Before a large deletion',
};

export interface VersionMeta {
  schemaVersion: number;
  id: string;
  /** The document history this belongs to. See WritingDoc.historyId. */
  historyId: string;
  kind: VersionKind;
  /** What the writer called it, or why the app saved it. Can be empty, and needn't be unique. */
  name: string;
  note: string;
  /** The document's title at the time, for display. A restore doesn't change the title. */
  title: string;
  wordCount: number;
  /** Change since the previous entry; null for the first one. */
  wordDelta: number | null;
  /** The nearest heading before the first change. */
  location: string | null;
  /** Opening words of the first changed paragraph. */
  excerpt: string;
  /** The excerpt is text that was removed, because nothing was added there. */
  excerptRemoved: boolean;
  /** The size of the compressed snapshot. */
  bytes?: number;
  /**
   * Identifies the text, so finding a duplicate needn't open the snapshot. Older records
   * have none, and where hashing isn't available neither do new ones, so it's only a shortcut.
   * Older copies of the app ignore it, so the schema version stays the same.
   */
  contentHash?: string;
  /** Times are UTC, in milliseconds since 1970, like the rest of the app. */
  createdAt: number;
  updatedAt: number;
  /** Set once it's deleted. Its snapshot has gone by then, and only this record remains. */
  deletedAt?: number;
}

export interface Snapshot {
  schemaVersion: number;
  title: string;
  content: JSONContent;
}

// ---------- compression ----------

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // A bad input fails both the write and the read. The read below reports it.
  writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close()).catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export const gzipJSON = (value: unknown) => pipeThrough(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('gzip'));

export const gunzipJSON = async (bytes: Uint8Array): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await pipeThrough(bytes, new DecompressionStream('gzip'))));

export async function encodeSnapshot(title: string, content: JSONContent): Promise<Uint8Array> {
  const snapshot: Snapshot = { schemaVersion: VERSION_SCHEMA, title, content };
  return gzipJSON(snapshot);
}

export async function decodeSnapshot(bytes: Uint8Array): Promise<Snapshot> {
  const snapshot = await gunzipJSON(bytes) as Partial<Snapshot>;
  if (typeof snapshot.schemaVersion !== 'number' || snapshot.content?.type !== 'doc') {
    throw new Error("This version's data isn't readable.");
  }
  if (snapshot.schemaVersion > VERSION_SCHEMA) {
    throw new Error('This version was saved by a newer copy of AuthorsNote. Update the app to open it.');
  }
  return { schemaVersion: snapshot.schemaVersion, title: snapshot.title ?? '', content: snapshot.content };
}

// ---------- comparing text ----------

/** A hash of the text exactly as it's stored. Undefined on an insecure page, where browsers don't offer hashing. */
export async function hashContent(content: JSONContent): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Whether a version holds this text, opening its snapshot only if there's no hash to go by. */
export async function holdsContent(
  version: VersionMeta, content: JSONContent, hash: string | undefined, readContent: (version: VersionMeta) => Promise<JSONContent | null | undefined>,
): Promise<boolean> {
  if (version.contentHash && hash) return version.contentHash === hash;
  return JSON.stringify(await readContent(version)) === JSON.stringify(content);
}

// ---------- describing a change ----------

const EXCERPT_CHARS = 90;

/** The words in a block, with spaces where text would otherwise run together. */
function blockText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content ?? []).map(blockText).join(node.content?.some((c) => c.type !== 'text' && c.type !== 'hardBreak') ? ' ' : '');
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

function shorten(text: string): string {
  if (text.length <= EXCERPT_CHARS) return text;
  const cut = text.slice(0, EXCERPT_CHARS);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const firstText = (blocks: JSONContent[]) => {
  for (const block of blocks) {
    const text = tidy(blockText(block));
    if (text) return text;
  }
  return '';
};

export interface ChangeSummary {
  location: string | null;
  excerpt: string;
  excerptRemoved: boolean;
}

/**
 * Says where a document first differs from its previous version, so the writer
 * can recognise an entry in the list without opening it. With no previous version,
 * the excerpt is how the document opens.
 */
export function describeChange(previous: JSONContent | null, current: JSONContent): ChangeSummary {
  const after = current.content ?? [];
  if (!previous) return { location: null, excerpt: shorten(firstText(after)), excerptRemoved: false };
  const before = previous.content ?? [];
  const same = (a: JSONContent, b: JSONContent) => JSON.stringify(a) === JSON.stringify(b);

  let start = 0;
  while (start < before.length && start < after.length && same(before[start], after[start])) start++;
  let end = 0;
  while (
    end < before.length - start && end < after.length - start
    && same(before[before.length - 1 - end], after[after.length - 1 - end])
  ) end++;

  const added = after.slice(start, after.length - end);
  const removed = before.slice(start, before.length - end);
  const addedText = firstText(added);
  let location: string | null = null;
  for (let i = Math.min(start, after.length - 1); i >= 0; i--) {
    if (after[i].type === 'heading') {
      location = shorten(tidy(blockText(after[i]))) || null;
      break;
    }
  }
  if (addedText) return { location, excerpt: shorten(addedText), excerptRemoved: false };
  return { location, excerpt: shorten(firstText(removed)), excerptRemoved: !!firstText(removed) };
}

// ---------- recovery points ----------

/**
 * Is this much of a drop in words, in one edit, worth a recovery point? It takes
 * 500 words, or 20% of the document if that's fewer, but never under 100 words,
 * so trimming a short draft doesn't save one.
 */
export function isLargeDeletion(wordsBefore: number, wordsAfter: number): boolean {
  return wordsBefore - wordsAfter >= Math.max(100, Math.min(500, wordsBefore * 0.2));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const RECENT_LIMIT = 20;
const KEEP_DAILY_MS = 30 * DAY_MS;
const KEEP_WEEKLY_MS = 12 * WEEK_MS;

/**
 * The recovery points that have outlived their use. All of the last 24 hours stay,
 * up to 20. After that it's the newest of each day until 30 days, then the newest
 * of each week until 12 weeks, then none. Saved versions are never included.
 */
export function recoveryPointsToThin(versions: VersionMeta[], now = Date.now()): VersionMeta[] {
  const points = versions.filter((v) => v.kind === 'recovery' && isLive(v)).sort(newestFirst);
  const periods = new Set<string>();
  const firstInPeriod = (period: string) => {
    if (periods.has(period)) return false;
    periods.add(period);
    return true;
  };
  let recent = 0;
  return points.filter((v) => {
    const age = now - v.createdAt;
    if (age < DAY_MS) return ++recent > RECENT_LIMIT;
    if (age < KEEP_DAILY_MS) return !firstInPeriod(toDayKey(new Date(v.createdAt)));
    if (age < KEEP_WEEKLY_MS) return !firstInPeriod(`week ${Math.floor(v.createdAt / WEEK_MS)}`);
    return true;
  });
}

// ---------- lists ----------

export const newestFirst = (a: { createdAt: number }, b: { createdAt: number }) => b.createdAt - a.createdAt;

export const isLive = (v: { deletedAt?: number }) => v.deletedAt === undefined;

/** Drops tombstones that have been kept for long enough. */
export const withoutExpired = <T extends { deletedAt?: number }>(versions: T[], now = Date.now()) =>
  versions.filter((v) => v.deletedAt === undefined || now - v.deletedAt < TOMBSTONE_MS);

/** Turns a record into its tombstone. */
export const toTombstone = <T extends { deletedAt?: number; updatedAt: number }>(v: T, now = Date.now()): T => ({ ...v, deletedAt: now, updatedAt: now });

/** Does a saved version already use this name? Names may repeat; the dialog just says so. */
export const nameInUse = (versions: Pick<VersionMeta, 'kind' | 'name'>[], name: string) => {
  const wanted = name.trim().toLowerCase();
  return !!wanted && versions.some((v) => v.kind === 'saved' && v.name.trim().toLowerCase() === wanted);
};

/** Filters by name and note, ignoring case. */
export function searchVersions(versions: VersionMeta[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return versions;
  return versions.filter((v) => v.name.toLowerCase().includes(q) || v.note.toLowerCase().includes(q));
}

// ---------- wording ----------

/** "340 KB" or "1.2 MB". */
export function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024).toLocaleString()} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
};

/** "Tue, 8 Dec 2026, 9:14 pm", in the writer's own time zone and language. */
export const versionDate = (at: number) => new Date(at).toLocaleString(undefined, DATE_FORMAT);

/** The name, or the date for a version saved without one. */
export const versionLabel = (v: Pick<VersionMeta, 'name' | 'createdAt'>) => v.name.trim() || versionDate(v.createdAt);

/** "+1,204" or "−30". Empty for no earlier version to compare with. */
export function wordDeltaLabel(delta: number | null): string {
  if (delta === null) return '';
  const size = Math.abs(delta).toLocaleString();
  return delta < 0 ? `−${size}` : `+${size}`;
}
