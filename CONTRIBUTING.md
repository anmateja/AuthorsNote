# Contributing to AuthorsNote

Thanks for wanting to help. AuthorsNote is a spare-time project with one maintainer, so a little
structure keeps things moving.

## What's welcome

- **Bug reports.** Open an issue with what you did, what you expected, what happened instead, and
  whether you were using the desktop app (with your Windows version) or the browser.
- **Small pull requests.** Bug fixes, typos, documentation and small improvements: go ahead and open
  a pull request.
- **Bigger changes: open an issue first.** A new feature, a redesign, or anything that touches several
  parts of the app should start as an issue, so we can agree on it before you spend time on it. I may
  say no, or ask for it to be smaller, and that isn't a judgement of your work.

Replies can take a few days.

## Licence

AuthorsNote is under the [GNU General Public License v3.0](LICENSE). By sending a pull request you
agree that your contribution is released under the same licence. There's no separate agreement to sign.

## Getting set up

```bash
npm install
npm run dev
```

`npm run dev` runs the browser version at http://localhost:5173. The README has the desktop commands,
and a map of the code.

## Before you send a pull request

Run these. The same checks run on GitHub, and a pull request needs them to pass.

```bash
npm run typecheck
npm test
```

If your change touches the desktop app (menus, windows, files, the `electron/` folder), also run
`npm run test:e2e`. It takes a few minutes, and it isn't run on GitHub yet.

Please also:

- **Add or update tests** for what you changed. Tests for app code sit next to it
  (`src/lib/store.test.ts`), and the README's Testing section explains the rest.
- **Keep the pull request to one thing.** Two separate fixes are easier to review as two pull requests.
- **Describe what changed and why**, and how you checked it. A screenshot helps for anything visual.
- **Match the surrounding code.** Follow the style of the file you're in; there's no extra formatter to run.

## What I look for

- Documents and word counts must never be lost or changed by accident. Anything that touches how words
  are counted, saved or imported gets the most careful review.
- The browser and desktop versions share their code, so a change should work in both.
- Keep the interface keyboard-friendly and readable by screen readers, as the existing parts are.

## Security problems

Please don't report security problems in a public issue. See [SECURITY.md](SECURITY.md).
