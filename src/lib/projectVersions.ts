import type { JSONContent } from '@tiptap/core';
import { versionDate, type Snapshot } from './versions';

/**
 * A project version marks a whole project, such as "Draft 1 finished". It holds no
 * text of its own: it points at one saved version of each document, and those are
 * kept with their documents, where they never change. The one exception is a
 * document that gets deleted, whose version is copied into the project's records
 * first so that restoring can bring it back.
 */
export interface ProjectVersionEntry {
  /** Stays the same through renames and moves. See WritingDoc.historyId. */
  historyId: string;
  versionId: string;
  /** The document's title at the time, for when the document has gone. */
  title: string;
  wordCount: number;
}

export interface ProjectVersion {
  schemaVersion: number;
  id: string;
  projectId: string;
  name: string;
  note: string;
  entries: ProjectVersionEntry[];
  /** Documents that couldn't be included, because their files couldn't be found. */
  skipped: string[];
  /** The app saved this just before a restore, to undo it with. */
  beforeRestore?: boolean;
  createdAt: number;
  updatedAt: number;
  /** Set once it's deleted. Only this record remains, for a later sync to pass the deletion on. */
  deletedAt?: number;
}

export const projectVersionLabel = (v: Pick<ProjectVersion, 'name' | 'createdAt'>) => v.name.trim() || versionDate(v.createdAt);

export const projectVersionWords = (v: Pick<ProjectVersion, 'entries'>) => v.entries.reduce((sum, e) => sum + e.wordCount, 0);

/** What saving the current text before a restore is called. Undoing a restore is a restore too, so it says so. */
export const nameBeforeRestoring = (v: ProjectVersion) =>
  v.beforeRestore ? 'Before undoing a restore' : `Before restoring "${projectVersionLabel(v)}"`;

/** What restoring would do to one document. */
export type RestoreItem =
  /** Its text would change. `elsewhere` means it has since left this project: it's restored where it now is. */
  | { kind: 'change'; title: string; historyId: string; docId: string; from: number; to: number; elsewhere: boolean; content: JSONContent }
  /** It's been deleted, and would come back as a new document. */
  | { kind: 'bringBack'; title: string; historyId: string; to: number; content: JSONContent }
  /** It's already the same as this version. */
  | { kind: 'same'; title: string; docId: string }
  /** It's in this version, but restoring can't reach it. */
  | { kind: 'lost'; title: string; reason: string }
  /** It's in the project, but not in this version, so restoring leaves it alone. */
  | { kind: 'notInVersion'; title: string; docId: string; words: number };

/** The parts of a document that planning a restore needs. */
export interface PlanDoc {
  id: string;
  title: string;
  content: JSONContent;
  wordCount: number;
  status?: string;
  projectId?: string | null;
  historyId?: string;
}

/** A version's text, or null if it's not there. Throws if it's there but can't be read. */
export type ReadVersion = (entry: ProjectVersionEntry, doc: PlanDoc | undefined) => Promise<Snapshot | null>;

const LOST = {
  gone: "This document has gone, and no copy of it was kept.",
  noFile: "Its file can't be found.",
  noVersion: 'The version it used has been deleted.',
  unreadable: "This version can't be read.",
};

/**
 * Works out what restoring a project version would do. It only reads, so nothing
 * has changed yet, and a version that can't be used is found before anything is.
 * `validate` throws if text doesn't fit the editor.
 */
export async function planRestore(
  version: ProjectVersion, docs: PlanDoc[], read: ReadVersion, validate: (content: JSONContent) => void,
): Promise<RestoreItem[]> {
  const items: RestoreItem[] = [];
  const reached = new Set<string>();
  for (const entry of version.entries) {
    // A copy of a file can share its history. The one in the project is the one meant.
    const sharing = docs.filter((d) => d.historyId === entry.historyId);
    const doc = sharing.find((d) => d.projectId === version.projectId) ?? sharing[0];
    if (doc) reached.add(doc.id);
    const title = doc?.title ?? entry.title;
    if (doc?.status === 'missing') {
      items.push({ kind: 'lost', title, reason: LOST.noFile });
      continue;
    }
    let snapshot: Snapshot | null;
    try {
      snapshot = await read(entry, doc);
      if (snapshot) validate(snapshot.content);
    } catch {
      items.push({ kind: 'lost', title, reason: LOST.unreadable });
      continue;
    }
    if (!snapshot) {
      items.push({ kind: 'lost', title, reason: doc ? LOST.noVersion : LOST.gone });
    } else if (!doc) {
      items.push({ kind: 'bringBack', title, historyId: entry.historyId, to: entry.wordCount, content: snapshot.content });
    } else if (JSON.stringify(doc.content) === JSON.stringify(snapshot.content)) {
      items.push({ kind: 'same', title, docId: doc.id });
    } else {
      items.push({
        kind: 'change', title, historyId: entry.historyId, docId: doc.id, from: doc.wordCount, to: entry.wordCount,
        elsewhere: doc.projectId !== version.projectId, content: snapshot.content,
      });
    }
  }
  for (const doc of docs) {
    if (doc.projectId === version.projectId && !reached.has(doc.id)) {
      items.push({ kind: 'notInVersion', title: doc.title, docId: doc.id, words: doc.wordCount });
    }
  }
  return items.sort((a, b) => a.title.localeCompare(b.title));
}
