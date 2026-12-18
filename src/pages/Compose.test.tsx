import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor, JSONContent } from '@tiptap/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Compose } from './Compose';
import { Write } from './Write';
import { nodeText } from '../lib/compare';
import { todayKey } from '../lib/dates';
import { getSprint, sprintActions, sprintWords } from '../lib/sprint';
import { actions, getState } from '../lib/store';
import longestNight from '../../test/fixtures/longest-night.json';
import { resetStore } from '../../test/helpers';

beforeEach(resetStore);

const night1 = { type: 'doc', content: longestNight.draft1 } as JSONContent;
const night2 = { type: 'doc', content: longestNight.draft2 } as JSONContent;
const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

const today = () => getState().daily[todayKey()] ?? 0;
const act2 = (fn: () => unknown) => act(async () => { await fn(); });
const editor = () => (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const app = (id: string, path = 'compose') => (
  <MemoryRouter initialEntries={[`/${path}/${id}`]}>
    <Routes>
      <Route path="/compose/:id" element={<Compose />} />
      <Route path="/write/:id" element={<Write />} />
      <Route path="/" element={<p>Home</p>} />
    </Routes>
  </MemoryRouter>
);

const words = (content: JSONContent) => nodeText(content).split(/\s+/).filter(Boolean).length;

async function twoDocs(base: JSONContent = night1, other: JSONContent = night2) {
  const id = await actions.createDoc('Base doc', base, words(base));
  const otherId = await actions.createDoc('Other doc', other, words(other));
  return { id, otherId };
}

const status = () => screen.getByRole('status');
const passages = () => [...document.querySelectorAll<HTMLElement>('.compose-card')];
const passage = (text: string) => {
  const found = passages().find((card) => card.textContent?.includes(text));
  if (!found) throw new Error(`no passage has: ${text}`);
  return found;
};
const choose = async (text: string, choice: 'Base' | 'Other' | 'Both' | 'Neither') => {
  fireEvent.click(within(passage(text)).getByRole('radio', { name: new RegExp(`^${choice}`) }));
  await act2(() => {});
};
/** Everything saved so far has reached storage. */
const saved = (id: string) => actions.hasCompose(id);

/** Chooses the other draft and starts. Starting has to wait for the list of versions to load. */
async function startWith(other: string) {
  const go = await screen.findByRole('button', { name: 'Start composing' });
  await waitFor(() => expect(within(screen.getByLabelText('Other draft')).queryByRole('option', { name: /^Choose/, hidden: true })).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Other draft'), { target: { value: other } });
  await waitFor(() => expect(go).toBeEnabled());
  fireEvent.click(go);
}

async function start(id: string, otherId: string) {
  const view = render(app(id));
  await startWith(`doc:${otherId}`);
  await waitFor(() => expect(status()).not.toHaveTextContent('Matching'));
  return view;
}

const finish = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Finish…' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Build the new draft' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/new draft is ready|Couldn't apply/));
};

describe('choosing the drafts', () => {
  it('needs two different drafts', async () => {
    const { id, otherId } = await twoDocs();
    render(app(id));
    const go = await screen.findByRole('button', { name: 'Start composing' });
    expect(go).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Other draft'), { target: { value: `doc:${otherId}` } });
    await waitFor(() => expect(go).toBeEnabled());
  });

  it('offers versions of this document and other documents, and compares a version', async () => {
    const id = await actions.createDoc('Doc', doc(p('the old ferry left at dawn')), 6);
    const version = (await actions.saveVersion(id, { name: 'First draft' }))!;
    actions.saveContent(id, doc(p('the new ferry left at dawn')), 6, 0);
    render(app(id));
    expect(await within(await screen.findByLabelText('Base draft')).findByRole('option', { name: /First draft/ })).toBeInTheDocument();
    await startWith(`version:${version.id}`);
    await waitFor(() => expect(status()).toHaveTextContent('0 of 1 differences chosen'));
    expect(document.querySelector('.diff-removed')).toHaveTextContent('new');
    expect(document.querySelector('.diff-added')).toHaveTextContent('old');
  });

  it("explains itself when the document isn't there, as the Write page does", async () => {
    render(app('nothing'));
    expect(await screen.findByRole('heading', { name: 'Document not found' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Back to home' }));
    expect(await screen.findByText('Home')).toBeInTheDocument();
  });

  it("says so when the composition can't be opened, and can start over", async () => {
    const { id } = await twoDocs();
    const read = vi.spyOn(actions, 'readCompose').mockRejectedValueOnce(new Error('Its saved choices are damaged.'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(app(id));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: "Couldn't open this composition" })).toBeInTheDocument();
    expect(alert).toHaveTextContent('Its saved choices are damaged.');
    expect(within(alert).getByRole('link', { name: 'Back to writing' })).toHaveAttribute('href', `/write/${id}`);

    fireEvent.click(within(alert).getByRole('button', { name: 'Start over' }));
    expect(await screen.findByRole('button', { name: 'Start composing' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    read.mockRestore();
    vi.restoreAllMocks();
  });
});

describe('seeing the differences', () => {
  it('shows each kind of difference in words', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    expect(within(passage('The Yule log')).getByText('Paragraphs joined into one')).toBeInTheDocument();
    expect(within(passage('The hound on the step')).getByText('One paragraph split in the other draft')).toBeInTheDocument();
    expect(within(passage('"Are they real?"')).getByText('Only in the base')).toBeInTheDocument();
    expect(within(passage('"And if I cannot?"')).getByText('Only in the other draft')).toBeInTheDocument();
    expect(within(passage('Marigold thought about')).getByText(/^Probably moved/)).toBeInTheDocument();
    expect(within(passage('The dog stayed')).getByText('Probably the same passage, rewritten')).toBeInTheDocument();
  });

  it('marks changed words with more than colour, for screen readers too', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    const card = passage('"Four,"');
    expect(card.querySelector('del')).toHaveTextContent('only in the base: Tilly');
    expect(card.querySelector('ins')).toHaveTextContent('only in the other draft: Tamsin');
  });

  it('folds away what is the same', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    expect(passages().some((card) => card.textContent?.includes('She opened the door'))).toBe(false);
    expect(screen.getAllByText(/passages? (is|are) the same/).length).toBeGreaterThan(0);
  });

  it('says when a name may have changed', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    expect(screen.getByText(/Tilly became Tamsin in 6 passages/)).toBeInTheDocument();
  });

  it('says so when there is nothing to choose', async () => {
    const { id, otherId } = await twoDocs(doc(p('all the same')), doc(p('all the same')));
    await start(id, otherId);
    expect(status()).toHaveTextContent('no differences');
  });
});

describe('stopping and coming back', () => {
  it('keeps the choices, corrections and view through closing the page', async () => {
    const { id, otherId } = await twoDocs();
    const first = await start(id, otherId);
    await choose('The dog stayed', 'Other');
    fireEvent.click(within(passage('The Yule log')).getByRole('button', { name: 'Not the same passage' }));
    await waitFor(() => expect(within(passage('The flame caught')).getByText('Only in the base')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    await act2(() => saved(id));
    first.unmount();

    render(app(id));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Scenes' })).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'Passages' }));
    await waitFor(() => expect(within(passage('The dog stayed')).getByRole('radio', { name: /^Other/ })).toBeChecked());
    expect(within(passage('The flame caught')).getByText('Only in the base')).toBeInTheDocument();
  });

  it('offers to continue from the Versions panel', async () => {
    const { id, otherId } = await twoDocs();
    const first = await start(id, otherId);
    first.unmount();
    render(app(id, 'write'));
    fireEvent.click(await screen.findByRole('button', { name: /Versions/ }));
    expect(await screen.findByRole('button', { name: 'Continue composing…' })).toBeInTheDocument();
  });

  it('offers to begin from the Versions panel when nothing is under way', async () => {
    const { id } = await twoDocs();
    render(app(id, 'write'));
    fireEvent.click(await screen.findByRole('button', { name: /Versions/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Compose a new draft…' }));
    expect(await screen.findByRole('button', { name: 'Start composing' })).toBeInTheDocument();
  });

  it('is unaffected by later edits, thinning and deletions, since it keeps its own copies', async () => {
    const id = await actions.createDoc('Doc', doc(p('the old ferry left at dawn')), 6);
    const point = (await actions.saveVersion(id, { name: 'A point', kind: 'recovery' }))!;
    actions.saveContent(id, doc(p('the new ferry left at dawn')), 6, 0);
    const first = render(app(id));
    await within(await screen.findByLabelText('Base draft')).findByRole('option', { name: /A point/ });
    await startWith(`version:${point.id}`);
    await waitFor(() => expect(status()).toHaveTextContent('0 of 1'));
    first.unmount();

    await actions.clearRecoveryPoints();
    expect(await actions.listVersions(id)).toEqual([]);
    actions.saveContent(id, doc(p('something else entirely now')), 4, 0);

    render(app(id));
    await waitFor(() => expect(status()).toHaveTextContent('0 of 1'));
    expect(document.querySelector('.diff-removed')).toHaveTextContent('new');
    expect(document.querySelector('.diff-added')).toHaveTextContent('old');
  });

  it("can start over, leaving the document alone", async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(await screen.findByRole('button', { name: 'Start composing' })).toBeInTheDocument();
    expect(await actions.hasCompose(id)).toBe(false);
    expect(getState().docs[id].content).toEqual(night1);
  });

  it("doesn't start over if the writer says no", async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await act2(() => {});
    expect(await actions.hasCompose(id)).toBe(true);
  });
});

describe('scenes', () => {
  it('explains what splits scenes, and uses a custom marker, saved with the document', async () => {
    const { id, otherId } = await twoDocs();
    const first = await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    expect(screen.getByText(/Headings, dividing lines and centred lines/)).toBeInTheDocument();
    const input = screen.getByLabelText(/Scene marker/);
    fireEvent.change(input, { target: { value: '~❄~' } });
    fireEvent.blur(input);
    await waitFor(() => expect(screen.getByRole('heading', { name: /^Scene 4/ })).toBeInTheDocument());
    expect(getState().docs[id].sceneMarker).toBe('~❄~');
    first.unmount();
    render(app(id));
    await waitFor(() => expect(status()).not.toHaveTextContent('Matching'));
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    expect((screen.getByLabelText(/Scene marker/) as HTMLInputElement).value).toBe('~❄~');
  });

  it('chooses for a whole scene, and each passage can still differ', async () => {
    const { id, otherId } = await twoDocs();
    await actions.setSceneMarker(id, '~❄~');
    await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    const scene = () => screen.getByRole('heading', { name: /^Scene 1/ }).closest('section')!;
    fireEvent.click(within(scene()).getByRole('radio', { name: /^Other/ }));
    await act2(() => {});
    expect(within(scene()).getByText(/^\d+ of \d+ differences chosen$/)).toBeInTheDocument();
    expect(within(scene()).getByRole('radio', { name: /^Other/ })).toBeChecked();

    fireEvent.click(within(scene()).getByText('Show the passages'));
    const details = scene().querySelector('details')!;
    fireEvent(details, new Event('toggle'));
    details.open = true;
    fireEvent(details, new Event('toggle'));
    await act2(() => {});
    const first = [...scene().querySelectorAll<HTMLElement>('details .compose-card')].find((card) => card.textContent?.includes('The snow came early'))!;
    fireEvent.click(within(first).getByRole('radio', { name: /^Base/ }));
    await act2(() => {});
    expect(within(scene()).getByText(/mixed$/)).toBeInTheDocument();
  });

  it('treats a draft with no breaks as one scene', async () => {
    const { id, otherId } = await twoDocs(doc(p('one thing here'), p('two things here')), doc(p('one thing here'), p('two things there')));
    await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    expect(screen.getAllByRole('heading', { name: /^Scene/ })).toHaveLength(1);
  });
});

describe('correcting a match', () => {
  it('matches two passages by hand, and it can be undone', async () => {
    const { id, otherId } = await twoDocs(
      doc(p('unchanged line here'), p('Anger kept everyone warm')),
      doc(p('unchanged line here'), p('Fury sheltered nobody there')),
    );
    await start(id, otherId);
    fireEvent.click(within(passage('Anger kept')).getByRole('button', { name: 'Match with…' }));
    const select = within(passage('Anger kept')).getByRole('combobox', { name: 'Passage in the other draft to match with' });
    fireEvent.change(select, { target: { value: within(select).getByRole('option', { name: /Fury sheltered/ }).getAttribute('value') } });
    await waitFor(() => expect(within(passage('Anger kept')).getByText('You matched these')).toBeInTheDocument());
    expect(passage('Anger kept')).toHaveTextContent('Fury sheltered');

    fireEvent.click(screen.getByRole('button', { name: 'Undo your last match correction' }));
    await waitFor(() => expect(within(passage('Anger kept')).getByText('Only in the base')).toBeInTheDocument());
  });

  it('dismisses a moved link, though sentences that really repeat still get a warning', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    await choose('She thought, too', 'Other');
    expect(within(passage('She thought, too')).getByText(/kept in both of its places/)).toBeInTheDocument();
    fireEvent.click(within(passage('She thought, too')).getByRole('button', { name: 'Not the same passage' }));
    await waitFor(() => expect(within(passage('She thought, too')).getByText('Only in the other draft')).toBeInTheDocument());
    expect(within(passage('She thought, too')).queryByText(/kept in both of its places/)).toBeNull();
    expect(within(passage('She thought, too')).getByText(/is also kept in another passage/)).toBeInTheDocument();
  });
});

describe('the keyboard', () => {
  it('moves between passages and chooses with number keys', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    const compose = document.querySelector('.compose')!;
    fireEvent.keyDown(compose, { key: 'j' });
    expect(document.activeElement).toBe(passages()[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'j' });
    expect(document.activeElement).toBe(passages()[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'k' });
    expect(document.activeElement).toBe(passages()[0]);

    fireEvent.keyDown(document.activeElement!, { key: '2' });
    await act2(() => {});
    expect(within(passages()[0]).getByRole('radio', { name: /^Other/ })).toBeChecked();
    expect(document.activeElement).toBe(passages()[1]);
  });

  it('leaves typing alone', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    fireEvent.click(screen.getByRole('button', { name: 'Scenes' }));
    const input = screen.getByLabelText(/Scene marker/);
    input.focus();
    fireEvent.keyDown(input, { key: 'j' });
    expect(document.activeElement).toBe(input);
  });

  it('labels every choice group for a screen reader', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    expect(within(passage('The dog stayed')).getByRole('group', { name: /^Which to keep: The dog stayed/ })).toBeInTheDocument();
  });
});

describe('finishing', () => {
  /** A draft with a little of everything that has to survive. */
  const rich: JSONContent = { type: 'paragraph', attrs: { textAlign: 'right' }, content: [
    { type: 'text', text: 'Bold words', marks: [{ type: 'bold' }] },
    { type: 'text', text: ' and a link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
  ] };
  const table: JSONContent = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('cell words here')] }] }] };
  const chat: JSONContent = { type: 'chat', attrs: { title: 'Group' }, content: [
    { type: 'chatMessage', attrs: { sender: 'Mara', time: '10:04' }, content: [{ type: 'text', text: 'on my way home now' }] },
  ] };

  it('tells the writer what will happen, including what is undecided', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    await choose('The dog stayed', 'Other');
    fireEvent.click(screen.getByRole('button', { name: 'Finish…' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/differences are not yet chosen, and will stay as the base/)).toBeInTheDocument();
    expect(dialog.getByText(/"Before composing"/)).toBeInTheDocument();
    expect(dialog.getByText(/Read the result through/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Keep choosing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getState().docs[id].content).toEqual(night1);
  });

  it('warns about what would repeat, including a sentence moved into another paragraph', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    await choose('Because tonight the Frost', 'Other');
    await choose('She thought, too', 'Other');
    fireEvent.click(screen.getByRole('button', { name: 'Finish…' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/2 passages are likely to repeat/)).toBeInTheDocument();
    expect(dialog.getByText(/Marigold thought about her grandmother/)).toBeInTheDocument();
    expect(dialog.getByText(/Help me with the cakes/)).toBeInTheDocument();
  });

  it('applies exactly the choices, with formatting, tables and chats intact', async () => {
    const shared = p('This opening line stays exactly as it was');
    const { id, otherId } = await twoDocs(
      doc(shared, p('Only the base has this and it gets left out')),
      doc(shared, rich, table, chat),
    );
    await start(id, otherId);
    await choose('Only the base has this', 'Neither');
    await choose('Bold words', 'Other');
    await choose('cell words here', 'Other');
    await choose('on my way home', 'Other');
    await finish();
    await waitFor(() => expect(getState().docs[id].content.content?.length).toBe(5));
    const { content } = getState().docs[id].content;
    // The last is the empty paragraph the editor always keeps after a chat, so there's somewhere to type.
    expect(content?.map(nodeText)).toEqual([nodeText(shared), nodeText(rich), nodeText(table), nodeText(chat), '']);
    expect(content?.[1]).toMatchObject(rich);
    expect(content?.[2].type).toBe('table');
    expect(content?.[3]).toMatchObject({ type: 'chat', attrs: { title: 'Group' } });
  });

  it('counts undecided passages as the base', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    await choose('The dog stayed', 'Other');
    await finish();
    await waitFor(() => expect(nodeText(getState().docs[id].content)).toContain('answered to Cake'));
    const text = getState().docs[id].content.content!.map(nodeText);
    expect(text).toContain(nodeText(longestNight.draft1[at('The snow came early')]));
    expect(text).not.toContain('The dog stayed. Tilly named him Sleet.');
  });
  const at = (words: string) => longestNight.draft1.findIndex((node) => nodeText(node).includes(words));

  it('leaves the counts alone, including through undo and redo', async () => {
    const { id, otherId } = await twoDocs();
    actions.saveContent(id, night1, words(night1), 500);
    const before = today();
    sprintActions.start(15);
    const sprintBefore = sprintWords(getSprint()!);
    await start(id, otherId);
    await choose('"And if I cannot?"', 'Other');
    await choose('"Then we\'ll both find out,"', 'Other');
    await finish();
    expect(today()).toBe(before);
    expect(sprintWords(getSprint()!)).toBe(sprintBefore);
    await act2(() => editor().commands.undo());
    expect(today()).toBe(before);
    expect(editor().getText()).not.toContain('And if I cannot?');
    await act2(() => editor().commands.redo());
    expect(today()).toBe(before);
    expect(editor().getText()).toContain('And if I cannot?');
    sprintActions.dismiss();
  });

  it('updates the word count to match the new text', async () => {
    const { id, otherId } = await twoDocs(doc(p('one two three')), doc(p('one two three'), p('four five six seven')));
    await start(id, otherId);
    await choose('four five six', 'Other');
    await finish();
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(7));
  });

  it('saves a version on each side, and ends the composition', async () => {
    const { id, otherId } = await twoDocs();
    await start(id, otherId);
    await choose('The dog stayed', 'Other');
    await finish();
    const savedOnes = async () => (await actions.listVersions(id)).filter((v) => v.kind === 'saved');
    await waitFor(async () => expect((await savedOnes()).map((v) => v.name)).toEqual(['After composing', 'Before composing']));
    const [after, before] = await savedOnes();
    expect((await actions.readVersion(id, before.id)).content).toEqual(night1);
    expect(nodeText((await actions.readVersion(id, after.id)).content)).toContain('answered to Cake');
    expect(await actions.hasCompose(id)).toBe(false);
  });

  it('says so if the document changed since composing began, and keeps those changes in a version', async () => {
    const { id, otherId } = await twoDocs();
    const first = await start(id, otherId);
    first.unmount();
    actions.saveContent(id, doc(p('written after composing began')), 4, 0);
    render(app(id));
    await waitFor(() => expect(status()).not.toHaveTextContent('Matching'));
    fireEvent.click(screen.getByRole('button', { name: 'Finish…' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/has changed since you started composing/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Build the new draft' }));
    await waitFor(async () => expect((await actions.listVersions(id)).map((v) => v.name)).toContain('After composing'));
    const before = (await actions.listVersions(id)).find((v) => v.name === 'Before composing')!;
    expect(nodeText((await actions.readVersion(id, before.id)).content)).toBe('written after composing began');
  });

  it("leaves the document and the composition alone if the result isn't valid", async () => {
    const { id, otherId } = await twoDocs(doc(p('one two three')), doc(p('one two three'), { type: 'nonsense' }));
    const first = await start(id, otherId);
    fireEvent.click(within(passages()[0]).getByRole('radio', { name: /^Other/ }));
    await act2(() => {});
    await finish();
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't apply your new draft");
    expect(getState().docs[id].content).toEqual(doc(p('one two three')));
    expect(await actions.hasCompose(id)).toBe(true);
    first.unmount();
  });

  it('takes its page format from the base, whichever text is kept', async () => {
    const formatted: JSONContent = { ...doc(p('one two three')), attrs: { format: 'manuscript' } };
    const { id, otherId } = await twoDocs(formatted, { ...doc(p('one two four')), attrs: { format: 'book' } });
    await start(id, otherId);
    await choose('one two three', 'Other');
    await finish();
    await waitFor(() => expect(nodeText(getState().docs[id].content)).toBe('one two four'));
    expect(getState().docs[id].content.attrs?.format).toBe('manuscript');
  });
});
