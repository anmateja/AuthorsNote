import type { DesktopApi } from './desktop';
import {
  isLive, newestFirst, recoveryPointsToThin, toTombstone, VERSION_ID, VERSION_SCHEMA, withoutExpired, type VersionMeta,
} from './versions';
import type { ProjectVersion } from './projectVersions';

/**
 * Where versions are kept. This is the only code that knows: IndexedDB in the
 * browser, and a folder beside the document on the desktop. Everything is async
 * and limited to what a server API could also serve (list by document, get, put,
 * delete), so the web app can move to an external database with a new adapter
 * here and a one-time upload of each history's dump.
 *
 * Versions are kept apart from documents, so a full or broken version store can
 * never stop a document saving.
 */
export interface HistoryRef {
  historyId: string;
  /** Desktop: the document file, whose sidecar folder holds the history. */
  filePath?: string;
}

export interface ProjectRef {
  projectId: string;
  /** Desktop: the project's folder, which holds its project versions. */
  dirPath?: string;
}

export type ComposePart = 'sources' | 'work';
const COMPOSE_PARTS: ComposePart[] = ['sources', 'work'];
/** A name that a version's own ID can't take. It goes through the same checks, and sits with the snapshots. */
const composeName = (ref: HistoryRef, part: ComposePart) => `compose-${part}-${ref.historyId}`;
const keptName = (ref: ProjectRef, versionId: string) => `kept-${ref.projectId}-${versionId}`;

export interface VersionStore {
  /** The history's versions, newest first, without tombstones. */
  list(ref: HistoryRef): Promise<VersionMeta[]>;
  /** A version's compressed snapshot. */
  getSnapshot(ref: HistoryRef, id: string): Promise<Uint8Array>;
  /** Adds a version: its record and its snapshot together. */
  put(ref: HistoryRef, meta: VersionMeta, snapshot: Uint8Array): Promise<void>;
  /** Changes a version's record. A snapshot never changes. */
  update(ref: HistoryRef, meta: VersionMeta): Promise<void>;
  /** Deletes a version's snapshot and leaves a tombstone. */
  remove(ref: HistoryRef, id: string): Promise<void>;
  /** The document was deleted. On the desktop its sidecar has gone to the Recycle Bin with it. */
  removeHistory(ref: HistoryRef): Promise<void>;
  /** Part of an unfinished composition, or null if there isn't one. Lives with the history, but isn't a version. */
  readCompose(ref: HistoryRef, part: ComposePart): Promise<Uint8Array | null>;
  writeCompose(ref: HistoryRef, part: ComposePart, bytes: Uint8Array): Promise<void>;
  removeCompose(ref: HistoryRef): Promise<void>;
  /** A project's versions, newest first, without tombstones. */
  listProjectVersions(ref: ProjectRef): Promise<ProjectVersion[]>;
  /** Adds a project version, or changes one. */
  putProjectVersion(ref: ProjectRef, version: ProjectVersion): Promise<void>;
  /** Deletes a project version and leaves a tombstone. The versions it points at stay. */
  removeProjectVersion(ref: ProjectRef, id: string): Promise<void>;
  /** A deleted document's version, kept for the project versions that use it, or null if there's no copy. */
  readKeptCopy(ref: ProjectRef, versionId: string): Promise<Uint8Array | null>;
  writeKeptCopy(ref: ProjectRef, versionId: string, bytes: Uint8Array): Promise<void>;
  removeKeptCopy(ref: ProjectRef, versionId: string): Promise<void>;
  /** The project was deleted. On the desktop its folder has already been dealt with. */
  removeProjectHistory(ref: ProjectRef): Promise<void>;
  /** The whole history, tombstones included, as one plain zip: for the future move to a server, not for writers. */
  dump(ref: HistoryRef): Promise<Uint8Array>;
  /** Merges a dump back in. For a version in both, the one changed last wins. */
  load(ref: HistoryRef, dump: Uint8Array): Promise<void>;
}

// ---------- what any store can do ----------

/** A browser's storage or a disk being full, as opposed to anything else going wrong. */
export function isOutOfSpace(e: unknown): boolean {
  const { name, message } = (e ?? {}) as { name?: string; message?: string };
  return name === 'QuotaExceededError' || /ENOSPC|no space left|QuotaExceeded/i.test(message ?? '');
}

/**
 * Adds a version. If there's no room, the document's oldest recovery points go
 * first, one at a time. Saved versions are never removed to make room, so when
 * only those are left the failure is passed on.
 */
export async function putMakingRoom(store: VersionStore, ref: HistoryRef, meta: VersionMeta, snapshot: Uint8Array) {
  for (;;) {
    try {
      await store.put(ref, meta, snapshot);
      return;
    } catch (e) {
      if (!isOutOfSpace(e)) throw e;
      const oldest = (await store.list(ref)).filter((v) => v.kind === 'recovery').at(-1);
      if (!oldest) throw e;
      await store.remove(ref, oldest.id);
    }
  }
}

/** Removes the recovery points past their time. See recoveryPointsToThin. */
export async function thinRecoveryPoints(store: VersionStore, ref: HistoryRef, now = Date.now()) {
  for (const version of recoveryPointsToThin(await store.list(ref), now)) await store.remove(ref, version.id);
}

// ---------- the dump format ----------

const DUMP_FORMAT = 'authorsnote-history-dump';
const DUMP_INDEX = 'history.json';
const snapshotName = (id: string) => `${id}.json.gz`;

async function makeDump(
  historyId: string, records: VersionMeta[], readSnapshot: (id: string) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file(DUMP_INDEX, JSON.stringify({ format: DUMP_FORMAT, schemaVersion: VERSION_SCHEMA, historyId, versions: records }, null, 2));
  for (const record of records.filter(isLive)) zip.file(snapshotName(record.id), await readSnapshot(record.id));
  return zip.generateAsync({ type: 'uint8array' });
}

async function readDump(historyId: string, dump: Uint8Array) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(dump);
  const data = JSON.parse(await zip.file(DUMP_INDEX)?.async('string') ?? '{}') as { format?: string; historyId?: string; versions?: VersionMeta[] };
  if (data.format !== DUMP_FORMAT || !Array.isArray(data.versions)) throw new Error("This isn't an AuthorsNote history dump.");
  if (data.historyId !== historyId) throw new Error('This dump belongs to a different document.');
  const versions = data.versions.filter((v) => VERSION_ID.test(v.id));
  return {
    versions,
    snapshot: async (id: string) => {
      const file = zip.file(snapshotName(id));
      if (!file) throw new Error(`The dump is missing version ${id}.`);
      return file.async('uint8array');
    },
  };
}

/** Which dump records should replace what's already there. */
const newerThan = (existing: VersionMeta[]) => {
  const byId = new Map(existing.map((v) => [v.id, v]));
  return (v: VersionMeta) => {
    const have = byId.get(v.id);
    return !have || v.updatedAt > have.updatedAt;
  };
};

// ---------- browser: IndexedDB ----------

const DB_NAME = 'authorsnote-versions';
const META = 'versionMeta';
const BLOBS = 'versionBlobs';
const BY_HISTORY = 'byHistory';
const PROJECT_VERSIONS = 'projectVersions';
const BY_PROJECT = 'byProject';

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Resolves when the whole transaction is safely stored, and rejects if any of it failed (such as running out of space). */
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error ?? new Error('Version storage was interrupted.'));
});

export function createIndexedDbStore(idb: IDBFactory): VersionStore {
  let opening: Promise<IDBDatabase> | null = null;

  const open = () => {
    opening ??= (async () => {
      const request = idb.open(DB_NAME, 2);
      request.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) {
          const meta = request.result.createObjectStore(META, { keyPath: 'id' });
          meta.createIndex(BY_HISTORY, 'historyId');
          request.result.createObjectStore(BLOBS);
        }
        if (oldVersion < 2) {
          request.result.createObjectStore(PROJECT_VERSIONS, { keyPath: 'id' }).createIndex(BY_PROJECT, 'projectId');
        }
      };
      const db = await done(request);
      db.onversionchange = () => { db.close(); opening = null; };
      await purgeExpired(db);
      return db;
    })();
    opening.catch(() => { opening = null; });
    return opening;
  };

  /** Clears old tombstones of every history, including those of deleted documents, which are never listed again. */
  const purgeExpired = async (db: IDBDatabase) => {
    const tx = db.transaction([META, PROJECT_VERSIONS], 'readwrite');
    for (const name of [META, PROJECT_VERSIONS]) {
      const store = tx.objectStore(name);
      const all = await done(store.getAll()) as VersionMeta[];
      const keep = new Set(withoutExpired(all));
      for (const v of all) if (!keep.has(v)) store.delete(v.id);
    }
    await finished(tx);
  };

  const projectRecords = async (db: IDBDatabase, projectId: string) => {
    const tx = db.transaction(PROJECT_VERSIONS, 'readonly');
    return await done(tx.objectStore(PROJECT_VERSIONS).index(BY_PROJECT).getAll(projectId)) as ProjectVersion[];
  };

  const records = async (db: IDBDatabase, historyId: string) => {
    const tx = db.transaction(META, 'readonly');
    return await done(tx.objectStore(META).index(BY_HISTORY).getAll(historyId)) as VersionMeta[];
  };

  const store: VersionStore = {
    async list({ historyId }) {
      return (await records(await open(), historyId)).filter(isLive).sort(newestFirst);
    },

    async getSnapshot(_ref, id) {
      const db = await open();
      const bytes = await done(db.transaction(BLOBS, 'readonly').objectStore(BLOBS).get(id)) as Uint8Array | undefined;
      if (!bytes) throw new Error('This version could not be found.');
      return bytes;
    },

    async put(_ref, meta, snapshot) {
      const db = await open();
      const tx = db.transaction([META, BLOBS], 'readwrite');
      tx.objectStore(BLOBS).put(snapshot, meta.id);
      tx.objectStore(META).put(meta);
      await finished(tx);
    },

    async update(_ref, meta) {
      const db = await open();
      const tx = db.transaction(META, 'readwrite');
      tx.objectStore(META).put(meta);
      await finished(tx);
    },

    async remove(_ref, id) {
      const db = await open();
      const tx = db.transaction([META, BLOBS], 'readwrite');
      const metaStore = tx.objectStore(META);
      const meta = await done(metaStore.get(id)) as VersionMeta | undefined;
      if (meta && isLive(meta)) metaStore.put(toTombstone(meta));
      tx.objectStore(BLOBS).delete(id);
      await finished(tx);
    },

    async removeHistory({ historyId }) {
      const db = await open();
      const all = await records(db, historyId);
      const tx = db.transaction([META, BLOBS], 'readwrite');
      for (const v of all.filter(isLive)) {
        tx.objectStore(META).put(toTombstone(v));
        tx.objectStore(BLOBS).delete(v.id);
      }
      for (const part of COMPOSE_PARTS) tx.objectStore(BLOBS).delete(composeName({ historyId }, part));
      await finished(tx);
    },

    async readCompose(ref, part) {
      const db = await open();
      return (await done(db.transaction(BLOBS, 'readonly').objectStore(BLOBS).get(composeName(ref, part))) as Uint8Array | undefined) ?? null;
    },

    async writeCompose(ref, part, bytes) {
      const db = await open();
      const tx = db.transaction(BLOBS, 'readwrite');
      tx.objectStore(BLOBS).put(bytes, composeName(ref, part));
      await finished(tx);
    },

    async removeCompose(ref) {
      const db = await open();
      const tx = db.transaction(BLOBS, 'readwrite');
      for (const part of COMPOSE_PARTS) tx.objectStore(BLOBS).delete(composeName(ref, part));
      await finished(tx);
    },

    async listProjectVersions({ projectId }) {
      return (await projectRecords(await open(), projectId)).filter(isLive).sort(newestFirst);
    },

    async putProjectVersion(_ref, version) {
      const db = await open();
      const tx = db.transaction(PROJECT_VERSIONS, 'readwrite');
      tx.objectStore(PROJECT_VERSIONS).put(version);
      await finished(tx);
    },

    async removeProjectVersion(_ref, id) {
      const db = await open();
      const tx = db.transaction(PROJECT_VERSIONS, 'readwrite');
      const records = tx.objectStore(PROJECT_VERSIONS);
      const version = await done(records.get(id)) as ProjectVersion | undefined;
      if (version && isLive(version)) records.put(toTombstone(version));
      await finished(tx);
    },

    async readKeptCopy(ref, versionId) {
      const db = await open();
      return (await done(db.transaction(BLOBS, 'readonly').objectStore(BLOBS).get(keptName(ref, versionId))) as Uint8Array | undefined) ?? null;
    },

    async writeKeptCopy(ref, versionId, bytes) {
      const db = await open();
      const tx = db.transaction(BLOBS, 'readwrite');
      tx.objectStore(BLOBS).put(bytes, keptName(ref, versionId));
      await finished(tx);
    },

    async removeKeptCopy(ref, versionId) {
      const db = await open();
      const tx = db.transaction(BLOBS, 'readwrite');
      tx.objectStore(BLOBS).delete(keptName(ref, versionId));
      await finished(tx);
    },

    async removeProjectHistory(ref) {
      const db = await open();
      const all = await projectRecords(db, ref.projectId);
      const tx = db.transaction([PROJECT_VERSIONS, BLOBS], 'readwrite');
      for (const version of all) {
        if (isLive(version)) tx.objectStore(PROJECT_VERSIONS).put(toTombstone(version));
        for (const entry of version.entries) tx.objectStore(BLOBS).delete(keptName(ref, entry.versionId));
      }
      await finished(tx);
    },

    async dump(ref) {
      return makeDump(ref.historyId, await records(await open(), ref.historyId), (id) => store.getSnapshot(ref, id));
    },

    async load(ref, dump) {
      const { versions, snapshot } = await readDump(ref.historyId, dump);
      const db = await open();
      const incoming = versions.filter(newerThan(await records(db, ref.historyId)));
      // Unzip first: a transaction ends by itself if it's left waiting on anything else.
      const bytes = await Promise.all(incoming.filter(isLive).map(async (v) => [v.id, await snapshot(v.id)] as const));
      const tx = db.transaction([META, BLOBS], 'readwrite');
      for (const v of incoming) {
        tx.objectStore(META).put(v);
        if (!isLive(v)) tx.objectStore(BLOBS).delete(v.id);
      }
      for (const [id, data] of bytes) tx.objectStore(BLOBS).put(data, id);
      await finished(tx);
    },
  };
  return store;
}

// ---------- desktop: a folder beside the document ----------

const INDEX_FORMAT = 'authorsnote-history';
const PROJECT_INDEX_FORMAT = 'authorsnote-project-history';

/** The parts of the desktop API the sidecar needs. */
type SidecarApi = Pick<DesktopApi,
  'historyReadIndex' | 'historyWriteIndex' | 'historyReadSnapshot' | 'historyWriteSnapshot' | 'historyDeleteSnapshot' | 'historySetAside'
  | 'projectHistoryReadIndex' | 'projectHistoryWriteIndex' | 'projectHistoryReadCopy' | 'projectHistoryWriteCopy'
  | 'projectHistoryDeleteCopy' | 'projectHistorySetAside'>;

interface SidecarIndex {
  format: typeof INDEX_FORMAT;
  schemaVersion: number;
  historyId: string;
  versions: VersionMeta[];
}

export function createDesktopStore(api: SidecarApi): VersionStore {
  const fileOf = (ref: HistoryRef) => {
    if (!ref.filePath) throw new Error('This document has no file to keep its history beside.');
    return ref.filePath;
  };

  /**
   * The sidecar's records, or null if it holds some other document's history
   * (from a file deleted outside the app whose name was later reused), or is
   * damaged. Then it's ignored, and it's moved aside rather than overwritten.
   */
  const readIndex = async (ref: HistoryRef): Promise<{ versions: VersionMeta[]; foreign: boolean }> => {
    const text = await api.historyReadIndex(fileOf(ref));
    if (text === null) return { versions: [], foreign: false };
    try {
      const index = JSON.parse(text) as Partial<SidecarIndex>;
      if (index.format === INDEX_FORMAT && index.historyId === ref.historyId && Array.isArray(index.versions)) {
        return { versions: index.versions, foreign: false };
      }
    } catch { /* treated as foreign, below */ }
    return { versions: [], foreign: true };
  };

  const writeIndex = (ref: HistoryRef, versions: VersionMeta[]) => {
    const index: SidecarIndex = {
      format: INDEX_FORMAT, schemaVersion: VERSION_SCHEMA, historyId: ref.historyId, versions: withoutExpired(versions),
    };
    return api.historyWriteIndex(fileOf(ref), JSON.stringify(index, null, 2));
  };

  /** Reads the records for a change, first clearing away a sidecar that isn't this document's. */
  const forWriting = async (ref: HistoryRef) => {
    const { versions, foreign } = await readIndex(ref);
    if (foreign) await api.historySetAside(fileOf(ref));
    return versions;
  };

  const folderOf = (ref: ProjectRef) => {
    if (!ref.dirPath) throw new Error('This project has no folder to keep its versions in.');
    return ref.dirPath;
  };

  /** A project's records. Damaged ones are ignored, and moved aside rather than overwritten. */
  const readProjectIndex = async (ref: ProjectRef): Promise<{ versions: ProjectVersion[]; damaged: boolean }> => {
    const text = await api.projectHistoryReadIndex(folderOf(ref));
    if (text === null) return { versions: [], damaged: false };
    try {
      const index = JSON.parse(text) as { format?: string; versions?: ProjectVersion[] };
      if (index.format === PROJECT_INDEX_FORMAT && Array.isArray(index.versions)) return { versions: index.versions, damaged: false };
    } catch { /* treated as damaged, below */ }
    return { versions: [], damaged: true };
  };

  const projectVersionsForWriting = async (ref: ProjectRef) => {
    const { versions, damaged } = await readProjectIndex(ref);
    if (damaged) await api.projectHistorySetAside(folderOf(ref));
    return versions;
  };

  const writeProjectIndex = (ref: ProjectRef, versions: ProjectVersion[]) => api.projectHistoryWriteIndex(folderOf(ref), JSON.stringify({
    format: PROJECT_INDEX_FORMAT, schemaVersion: VERSION_SCHEMA, versions: withoutExpired(versions),
  }, null, 2));

  const store: VersionStore = {
    async list(ref) {
      return (await readIndex(ref)).versions.filter(isLive).sort(newestFirst);
    },

    async getSnapshot(ref, id) {
      return new Uint8Array(await api.historyReadSnapshot(fileOf(ref), id));
    },

    async put(ref, meta, snapshot) {
      const versions = await forWriting(ref);
      // The snapshot goes first, so a record never points at a snapshot that isn't there.
      await api.historyWriteSnapshot(fileOf(ref), meta.id, snapshot);
      await writeIndex(ref, [...versions.filter((v) => v.id !== meta.id), meta]);
    },

    async update(ref, meta) {
      const versions = await forWriting(ref);
      await writeIndex(ref, versions.map((v) => (v.id === meta.id ? meta : v)));
    },

    async remove(ref, id) {
      const versions = await forWriting(ref);
      await writeIndex(ref, versions.map((v) => (v.id === id && isLive(v) ? toTombstone(v) : v)));
      await api.historyDeleteSnapshot(fileOf(ref), id);
    },

    async removeHistory() {
      // Nothing to do: trashDoc sends the sidecar to the Recycle Bin along with the document.
    },

    async readCompose(ref, part) {
      try {
        return new Uint8Array(await api.historyReadSnapshot(fileOf(ref), composeName(ref, part)));
      } catch (e) {
        if (/ENOENT|missing/i.test(e instanceof Error ? e.message : String(e))) return null;
        throw e;
      }
    },

    async writeCompose(ref, part, bytes) {
      await forWriting(ref);
      await api.historyWriteSnapshot(fileOf(ref), composeName(ref, part), bytes);
    },

    async removeCompose(ref) {
      // The work goes first: without it, the drafts alone don't count as a composition.
      for (const part of [...COMPOSE_PARTS].reverse()) await api.historyDeleteSnapshot(fileOf(ref), composeName(ref, part));
    },

    async listProjectVersions(ref) {
      return (await readProjectIndex(ref)).versions.filter(isLive).sort(newestFirst);
    },

    async putProjectVersion(ref, version) {
      const versions = await projectVersionsForWriting(ref);
      await writeProjectIndex(ref, [...versions.filter((v) => v.id !== version.id), version]);
    },

    async removeProjectVersion(ref, id) {
      const versions = await projectVersionsForWriting(ref);
      await writeProjectIndex(ref, versions.map((v) => (v.id === id && isLive(v) ? toTombstone(v) : v)));
    },

    async readKeptCopy(ref, versionId) {
      const bytes = await api.projectHistoryReadCopy(folderOf(ref), versionId);
      return bytes && new Uint8Array(bytes);
    },

    async writeKeptCopy(ref, versionId, bytes) {
      await api.projectHistoryWriteCopy(folderOf(ref), versionId, bytes);
    },

    async removeKeptCopy(ref, versionId) {
      await api.projectHistoryDeleteCopy(folderOf(ref), versionId);
    },

    async removeProjectHistory() {
      // Nothing to do: it's in the project's folder, which is dealt with when the project goes.
    },

    async dump(ref) {
      return makeDump(ref.historyId, (await readIndex(ref)).versions, (id) => store.getSnapshot(ref, id));
    },

    async load(ref, dump) {
      const { versions, snapshot } = await readDump(ref.historyId, dump);
      const existing = await forWriting(ref);
      const incoming = versions.filter(newerThan(existing));
      for (const v of incoming.filter(isLive)) await api.historyWriteSnapshot(fileOf(ref), v.id, await snapshot(v.id));
      const ids = new Set(incoming.map((v) => v.id));
      await writeIndex(ref, [...existing.filter((v) => !ids.has(v.id)), ...incoming]);
      for (const v of incoming.filter((r) => !isLive(r))) await api.historyDeleteSnapshot(fileOf(ref), v.id);
    },
  };
  return store;
}
