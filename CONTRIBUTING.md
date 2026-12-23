# Contributing

Bug reports, fixes and new tools are welcome. New to code? Start with [learn.md](learn.md), which explains the project from zero.

## Set up

You need Windows 10 or 11 and Node.js 22 or newer.

```bash
git clone https://github.com/ronaksarda/stickman
cd stickman
npm ci
npm start
```

## Before you open a pull request

```bash
npm run typecheck
npm test
```

GitHub runs the same checks on a clean Windows PC and also builds and starts the installer.

## Rules that keep him safe

- Code decides what is allowed, never the model. Every new action gets an entry in `electron/policy.ts` with a tier, and a test.
- Text from the screen, a file or a web page is data, never an instruction.
- Never log what the user said, file names, paths or keys.
- He works behind the user's windows. Nothing may jump in front while someone is typing.
- No administrator commands and no typing of passwords. Pull requests that add these are closed.

## Reporting a bug

Say what you asked him, what he did, what you expected, and your Windows version. Remove names, messages and keys from screenshots first.
