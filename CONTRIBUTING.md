# Contributing

Thanks for taking a look.

## Before you start

- For changes to the format, open an issue first. Say what problem the change solves and what it breaks.
- Small fixes to code and docs can go straight to a pull request.

## Working on the code

- Node 22 or later. No dependencies.
- Run `npm test` before you push. New behaviour needs a test.
- `lib/ledger.js` and `lib/rules.js` are copied into `addon/lib/`. After editing them, run `scripts/sync-addon.sh`. A test fails if the copies differ.
- If you touch the add-on, run `npm run lint:addon`.
- The add-on must stay free of remote code, analytics and network requests unless the user turns the relay on.

## The demo rules

New rules are welcome only if they come with test messages, both scam and genuine, and an updated count in `docs/false-alarms.md`. Please do not tune rules to the sixteen samples.

## Style

Plain JavaScript modules, two-space indent, double quotes. Comments say why, not what. Keep user-facing text short and plain.

## Sign-off

By contributing you agree that your work is licensed under Apache-2.0.
