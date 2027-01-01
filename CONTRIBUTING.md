# Working on QuickTool

`main` is the version people install, so nobody works on it directly. Every change gets its own
branch, and goes into `main` through a pull request.

## Make a change

If you've been added to the project, clone it. If not, press **Fork** on GitHub and clone your copy.

```bash
git switch main
git pull
git switch -c short-name-for-the-change
```

Make the change, then check it:

```bash
npm run typecheck
npm run lint
npm test
npm run test:addin
```

Save it and send it up:

```bash
git add -A
git commit -m "What changed and why"
git push -u origin short-name-for-the-change
```

If you changed anything in `addin/QuickTool`, raise `version` in `QuickTool.manifest` too. Once it's
merged, GitHub publishes that version and **Check for Updates** offers it to everyone. The pull
request's title is what they read under "What changed", so write it for them.

Open a pull request on GitHub. Its tests run by themselves, and it can be merged once they pass.
Delete the branch afterwards.

To run the quick tests before every push:

```bash
git config core.hooksPath .githooks
```

## Get the newest version

```bash
git switch main
git pull
npm install
npx prisma migrate deploy
npx prisma generate
```

Then restart the app and the poller, and stop and run the add-in in Fusion. Back up your database
first if it has your own tools in it.

## Keep your shop's information out

This project is public. Your settings, `.env` and your tools from Fusion stay on your computer,
because git ignores them. Don't put part numbers, customers, addresses or passwords in code, tests,
screenshots or issues. Use made-up ones.

## Two rules for changes

- **Nothing writes to a machine.** QuickTool only reads.
- **Add a test** for anything that touches tool numbers, lengths or what's in the machine.
