/**
 * An unfinished composition: the two drafts being composed from, and the choices made so
 * far. It's kept with the document's version history (see history.ts), and composing
 * itself is in ../compose.ts and the Compose page.
 */
import {
  decodeSources, decodeWork, emptyWork, encodeSources, encodeWork, type ComposeSession, type ComposeSource, type ComposeSources, type ComposeWork,
} from '../compose';
import { VERSION_SCHEMA } from '../versions';
import { newId, state } from './state';
import { requestPersistentStorage } from './persistence';
import { enqueueFileTask } from './fileQueue';
import { updateDoc } from './documents';
import { historyRef, requireHistory, versions } from './history';

export const composeActions = {
  /** Starts composing, replacing any composition already under way. */
  async startCompose(id: string, base: ComposeSource, other: ComposeSource): Promise<ComposeSession> {
    const doc = state.docs[id];
    if (!doc || doc.status === 'loading' || doc.status === 'missing') throw new Error("This document isn't open.");
    requestPersistentStorage();
    if (!doc.historyId) updateDoc(id, { historyId: newId() });
    const sources: ComposeSources = { schemaVersion: VERSION_SCHEMA, base, other, startedAt: Date.now(), docUpdatedAt: state.docs[id].updatedAt };
    const work = emptyWork();
    const [sourceBytes, workBytes] = await Promise.all([encodeSources(sources), encodeWork(work)]);
    await enqueueFileTask(async () => {
      const ref = requireHistory(id);
      const store = versions();
      await store.removeCompose(ref);
      // The drafts go first, since a composition counts as there once its work is.
      await store.writeCompose(ref, 'sources', sourceBytes);
      await store.writeCompose(ref, 'work', workBytes);
    });
    return { sources, work };
  },

  /** The composition under way, or null if there's none. */
  async readCompose(id: string): Promise<ComposeSession | null> {
    return enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      if (!ref) return null;
      const store = versions();
      const workBytes = await store.readCompose(ref, 'work');
      const sourceBytes = workBytes && await store.readCompose(ref, 'sources');
      if (!workBytes || !sourceBytes) return null;
      return { sources: await decodeSources(sourceBytes), work: await decodeWork(workBytes) };
    });
  },

  /** Whether a composition is under way, without reading its drafts. */
  async hasCompose(id: string): Promise<boolean> {
    return enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      return !!ref && (await versions().readCompose(ref, 'work')) !== null;
    });
  },

  async saveComposeWork(id: string, work: ComposeWork) {
    const bytes = await encodeWork(work);
    await enqueueFileTask(() => versions().writeCompose(requireHistory(id), 'work', bytes));
  },

  /** Ends a composition, keeping nothing of it. The document isn't touched. */
  async endCompose(id: string) {
    await enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      if (ref) await versions().removeCompose(ref);
    });
  },
};
