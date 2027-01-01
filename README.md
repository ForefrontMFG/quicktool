# QuickTool

A cutting tool library and changeover helper for shops that program in Autodesk Fusion.

Pick the setups you're about to run, and QuickTool compares their tools with what's in the
machine: what's ready, what to load, what to build, what to touch off and what can come out.

It reads your machine and never writes to it. It was built in a shop with a Haas mill, but the
machine connection is a small, separate part, so you can add your own
([docs/connections.md](docs/connections.md)).

## Two ways to use it

| | Quick check | The full app |
|---|---|---|
| What you install | Only the Fusion add-in | The add-in, Node.js, PostgreSQL, and [Fusion-Essentials](#your-own-tools-from-fusion) to import your tools |
| What it does | Lists what to load, swap and take out for the open document | Also keeps your tool library, holders, bins, built assemblies, measured lengths, feeds and speeds, and changeover history |
| What it remembers | Nothing | Everything above |

The quick check grew out of [ToolSwap](https://github.com/ForefrontMFG/ToolSwap) and replaces it.

## Words used here

- **RTA:** a rotating tool assembly: a cutter in a holder at a set stickout.
- **Permanent tool:** an RTA that always keeps the same tool number.
- **Job tool:** a tool for one job. It gets a number from a small range that every job reuses.
- **Changeover:** the list of what to do at the machine before a job runs.

## Before you rely on it

- **Check every changeover at the machine.** QuickTool can only know what Fusion and the control
  tell it. It can't see a wrong cutter of about the right length.
- **It has no sign-in.** It's for one person on one computer, and it only answers on that
  computer. Don't open it to your network or the internet.
- **It can write to Fusion**, in two places, and only when you press the button: **Prepare**
  writes tool numbers into the open document, and the feeds and speeds page can send presets to
  your cloud library. Run `npm run fusion:backup` first.

## Set up the quick check

1. Download `QuickTool-….zip` from the [newest release](https://github.com/ForefrontMFG/quicktool/releases/latest)
   and unzip it somewhere it can stay.
2. In Fusion, open **Utilities > Scripts and Add-Ins**, press **+** and choose the `QuickTool` folder.
3. Select **QuickTool** and press **Run**. The panel opens on the right.
4. Under the machine's settings, choose how it's read and type its address.

Your settings are kept in `.quicktool-panel.json` in your home folder.

**To update it,** use **Utilities > Add-Ins > QuickTool: Check for Updates**. It shows what changed,
installs the new version when you say so, and saves the old one. If you changed the add-in's files
yourself, or got them with git, it tells you what's new but installs nothing.

## Set up the full app

Use the add-in from this copy of the project (`addin/QuickTool`) instead of the zip, so the two
stay the same version.

You need [Node.js](https://nodejs.org) 24, [PostgreSQL](https://www.postgresql.org) 16 or later,
and the add-in. It's used on macOS. Windows and Linux haven't been tried.

```bash
git clone https://github.com/ForefrontMFG/quicktool.git
cd quicktool
npm install
createdb quicktool
cp .env.example .env
```

1. Put your database login and your machine's address in `.env`.
2. Describe your machine in `quicktool.config.json`, which `npm install` made for you
   ([docs/configuration.md](docs/configuration.md)).
3. Make the tables and start the app:

```bash
npx prisma migrate deploy
npx prisma generate
npm run dev
```

4. Open <http://localhost:3100/import>. It shows 14 made-up sample tools, so you can look around
   before you connect Fusion.
5. In a second terminal, start reading the machine. Leave it running:

```bash
npm run poller
```

Use `npm run dev` every day too. A production build (`npm start`) turns everyone away, because
there's no sign-in yet.

### Your own tools from Fusion

To import your cloud tool library, you can use the free
[Fusion-Essentials](https://github.com/Philip-Mestenhauser/Fusion-Essentials/tree/MCP-Server)
add-in. It's a separate project by someone else. QuickTool was made with its `MCP-Server` branch.

1. Install Fusion-Essentials in Fusion, following its own README.
2. In its settings, turn on the MCP server and the setting that allows scripts.
3. Stop the add-in and run it again.

The script setting lets any program on your computer run scripts in Fusion. Read the add-in's notes
first, and turn the setting off when you aren't importing tools or sending presets.

Keep your tools in one cloud folder, put the folder's name in `.env`, and press **Read Fusion
again** on the import page. That only reads. The panel in Fusion doesn't need the MCP server.

If you imported the samples, start over with an empty database first.

## What's where

| Folder | What it is |
|---|---|
| `addin/QuickTool` | The Fusion add-in (Python) |
| `src/app`, `src/components` | The app's pages (Next.js) |
| `src/lib/machine-connections` | Reading a machine: one file for each kind |
| `src/lib/changeover` | Matching a job's tools and planning a changeover |
| `helpers/fusion-presets` | The script that writes presets to Fusion |
| `helpers/tool-tag` | Optional tool tags on a Brother QL-600 (macOS only) |
| `prisma` | The database |
| `data`, `quicktool.config.json`, `.env` | Yours. Git ignores them, except the sample tools |

## Guides

- [Settings](docs/configuration.md)
- [Connecting a Haas](docs/haas.md)
- [Connecting another machine, or a CSV file](docs/connections.md)
- [Changing the code: branches and pull requests](CONTRIBUTING.md)

## Working on it

```bash
npm run typecheck
npm run lint
npm test
npm run test:addin
```

The tests use made-up tools and a pretend machine, so they don't need Fusion, a machine or a
database.

## License

[MIT](LICENSE). Use it at your own risk: you're responsible for what runs on your machine.

QuickTool isn't connected with or endorsed by Autodesk or Haas Automation.
