// Tests text message conversations in the real desktop app: turning typed
// "Name: text" lines into a chat, how it looks, typing in it, editing it from a
// name, undo, find, word counts, and the document's file on disk.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-chat-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
try {
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  await page.getByText('New document', { exact: true }).click();
  await page.waitForSelector('.ProseMirror');

  const prose = page.locator('.ProseMirror');
  const chat = prose.locator('.chat');
  const statusBar = () => page.locator('.status-bar').innerText();
  const count = async (what) => Number((await statusBar()).match(new RegExp(`([\\d,]+) ${what}`))?.[1].replace(/,/g, ''));
  const docFile = () => {
    const files = fs.readdirSync(docs, { recursive: true }).filter((f) => f.endsWith('.nwd'));
    return files.length === 1 ? fs.readFileSync(path.join(docs, files[0]), 'utf8') : '';
  };

  await prose.click();
  for (const line of ['Her phone buzzed.', 'Reiya: are you coming back?', "Mara: I don't know", 'She stared at the screen.']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Backspace');
  await wait(800);
  const wordsBefore = await count('words in document');
  const todayBefore = await count('written today');

  // Select the two message lines with the keyboard.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('button', { name: /^Text messages/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Text messages' });
  await dialog.waitFor({ timeout: 3000 }).catch(() => {});
  check('the chat button opens the form', await dialog.isVisible());
  check('it starts with the selected lines', (await dialog.getByLabel('Message 1', { exact: true }).inputValue()) === 'are you coming back?'
    && (await dialog.getByLabel('Message 2', { exact: true }).inputValue()) === "I don't know");
  check('names come from "Name:"', (await dialog.getByLabel('Sender of message 1').inputValue()) === 'Reiya'
    && (await dialog.getByLabel('Sender of message 2').inputValue()) === 'Mara');
  await dialog.getByLabel(/Whose phone/).selectOption('Mara');
  // A one-word reply, added while converting: it should count, even though the
  // chat ends up with fewer words than the lines had.
  await dialog.getByRole('button', { name: 'Add message' }).click();
  check('a new message is a reply from the other person', (await dialog.getByLabel('Sender of message 3').inputValue()) === 'Reiya');
  const focused = await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Message 3', null, { timeout: 3000 })
    .then(() => true, () => false);
  check('typing goes to the new message', focused);
  await page.keyboard.type('ok');
  await dialog.getByLabel('Time of message 1').fill('11:52 PM');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await wait(300); // the editor takes focus back just after saving, as a person would wait to click

  const tip = page.getByRole('note', { name: 'Tip: typing in text messages' });
  check('the typing tip shows with the cursor in the chat', await tip.isVisible());
  check('it explains Enter and Shift+Enter', (await tip.innerText()).includes('starts a new line in the same message'));
  await tip.getByRole('button', { name: 'Close tip' }).click();
  check('Close hides it', (await tip.count()) === 0);
  check('the lines become a chat', (await chat.count()) === 1
    && (await chat.locator('.chat-text').allInnerTexts()).join('|') === "are you coming back?|I don't know|ok");
  check('the paragraphs around it stay', (await prose.locator(':scope > p').allInnerTexts()).join('|') === 'Her phone buzzed.|She stared at the screen.');
  const sent = chat.locator('.chat-sent');
  check("the phone owner's message is on the right", (await sent.evaluate((el) => getComputedStyle(el).textAlign)) === 'right');
  check('in a purple bubble', (await sent.locator('.chat-text').evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgb(169, 73, 214)');
  check("the other person's name shows", await chat.locator('.chat-received .chat-sender').first().isVisible());
  check('with the time', (await chat.locator('.chat-time').innerText()).trim() === '11:52 PM');
  check('names stop counting as words', (await count('words in document')) === wordsBefore - 2 + 1, await statusBar());
  check("today's count goes up by the new word only", (await count('written today')) === todayBefore + 1, await statusBar());

  // Move around the bubbles with the keyboard. A short pause after each key, as
  // a person would make, lets the editor catch up with where a click put the cursor.
  const where = () => page.evaluate(() => {
    const { $from } = document.querySelector('.ProseMirror').editor.state.selection;
    return `${$from.parent.textContent}@${$from.parentOffset}`;
  });
  const press = async (key) => { await page.keyboard.press(key); await wait(120); return where(); };
  await sent.locator('.chat-text').click();
  await wait(150);
  check('the tip stays closed while the cursor is still in the chat', (await tip.count()) === 0);
  check('clicking a bubble puts the cursor in it', (await where()).startsWith("I don't know@"), await where());
  check('End goes to the end of the message', (await press('End')) === "I don't know@12");
  check('Home goes to its start', (await press('Home')) === "I don't know@0");
  check('Down goes to the next message in one press', (await press('ArrowDown')) === 'ok@0');
  check('Up comes back in one press', (await press('ArrowUp')).startsWith("I don't know@"));

  // Type straight into the last bubble, Reiya's "ok".
  await chat.locator('.chat-text').last().click();
  await wait(150);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('please');
  const messages = () => chat.locator('.chat-msg').evaluateAll((els) => els.map((el) => `${el.className}:${el.querySelector('.chat-text').textContent}`));
  check('Enter starts another message from the same person', (await messages()).at(-1) === 'chat-msg chat-received:please'
    && (await chat.locator('.chat-sender').last().innerText()).startsWith('Reiya'), (await messages()).join(' | '));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('After.');
  check('the tip goes when the cursor leaves the chat', (await tip.count()) === 0);
  check('Enter on an empty message leaves the chat', (await prose.locator(':scope > p').allInnerTexts()).includes('After.'));
  check('typed words count as writing', (await count('written today')) === todayBefore + 3, await statusBar());

  // Click a name to edit the chat.
  await chat.locator('.chat-received .chat-sender').first().click();
  const edit = page.getByRole('dialog', { name: 'Edit text messages' });
  await edit.waitFor({ timeout: 3000 }).catch(() => {});
  check('clicking a name opens the chat to edit', await edit.isVisible());
  check('with all four messages', (await edit.getByRole('textbox', { name: /^Message \d/ }).count()) === 4);
  await edit.getByLabel('Message 1', { exact: true }).fill('are you ever coming back?');
  await edit.getByRole('button', { name: 'Save' }).click();
  check('the edit shows', (await chat.locator('.chat-text').first().innerText()) === 'are you ever coming back?');
  await prose.click();
  await page.keyboard.press('Control+z');
  check('Ctrl+Z undoes the edit', (await chat.locator('.chat-text').first().innerText()) === 'are you coming back?');

  await page.keyboard.press('Control+f');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Find'); // the find box takes the cursor a moment after opening
  await page.keyboard.type('coming');
  check('find looks inside chats', (await page.locator('.find-count').innerText()).endsWith('of 1'));
  await page.keyboard.press('Escape');

  await wait(1200);
  const file = docFile();
  check('the chat is saved in the file', file.includes('"chatMessage"') && file.includes('"sender":"Reiya"') && file.includes('"sent":true'));

  await page.locator('.brand').click();
  await page.waitForSelector('.doc-list');
  await page.locator('.doc-list li .doc-link').first().click();
  await page.waitForSelector('.ProseMirror');
  // Back into the chat: the tip shows again, until "Don't show this again".
  await chat.locator('.chat-text').first().click();
  await wait(150);
  check('the tip shows again on coming back into a chat', await tip.isVisible());
  await tip.getByLabel("Don't show this again").check();
  await tip.getByRole('button', { name: 'Close tip' }).click();
  await prose.locator(':scope > p').first().click();
  await chat.locator('.chat-text').first().click();
  await wait(150);
  check("after \"Don't show this again\", it doesn't come back", (await tip.count()) === 0);
  check('reopening keeps the chat', (await chat.locator('.chat-msg').count()) === 4 && (await chat.locator('.chat-time').innerText()).trim() === '11:52 PM');
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
