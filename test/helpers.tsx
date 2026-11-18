import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { actions, getState } from '../src/lib/store';
import { DEFAULT_SPRINT_MINUTES, sprintActions } from '../src/lib/sprint';
import { todayKey } from '../src/lib/dates';

/** Clears everything from the store, so each test starts empty. */
export async function resetStore() {
  const state = getState();
  for (const id of Object.keys(state.projects)) await actions.deleteProject(id, { keepDocs: false });
  for (const id of Object.keys(getState().docs)) await actions.deleteDoc(id);
  actions.applyMetrics({}, {});
  for (const f of getState().settings.customFormats) actions.deleteCustomFormat(f.id);
  actions.setChatTipHidden(false);
  actions.setTypewriterMode(false);
  actions.setSprintMinutes(DEFAULT_SPRINT_MINUTES);
  sprintActions.dismiss();
}

/** Renders inside a router, at the given URL. */
export const renderAt = (ui: ReactNode, url = '/') =>
  render(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>);

export const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

/** A document with words credited to today. */
export async function docWithWords(title: string, words: number, projectId: string | null = null) {
  const id = await actions.createDoc(title, undefined, undefined, projectId);
  actions.saveContent(id, paragraph('text'), words, words);
  return id;
}

export const today = todayKey;
