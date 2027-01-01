# Settings

Two files, both yours. Git ignores them.

- `.env`: addresses and the database login.
- `quicktool.config.json`: your shop and machine. `npm install` makes it from
  `quicktool.config.example.json`.

Restart the app and the poller after a change. If something in `quicktool.config.json` isn't
right, the app won't start, and the error names the setting.

## .env

| Setting | What it is |
|---|---|
| `DATABASE_URL` | Your PostgreSQL database |
| `MACHINE_HOST` | The machine's address, or the file's path for `csv` |
| `MACHINE_POLL_SECONDS` | How often the machine is read. At least 5 |
| `FUSION_MCP_URL` | The MCP server inside Fusion |
| `FUSION_TOOLS_FOLDER` | The cloud folder your tool libraries are in |

## The app

| Setting | What it is |
|---|---|
| `timeZone` | Such as `"America/Chicago"`. `null`: the computer's own |

## machine

| Setting | What it is |
|---|---|
| `name` | What you call it. Changing it later makes a second machine |
| `connection` | `"none"`, `"haas-mtconnect"` or `"csv"` ([connections](connections.md)) |
| `port` | `null`: the connection's usual one |
| `pocketCount` | Pockets in the changer, without the spindle |
| `highestTool` | The highest tool number the control has |
| `jobTools` | The range that's used again for every job. Numbers above it are permanent |
| `probeTool` | The probe's number, or `null`. QuickTool never plans, measures or takes out the probe |
| `maxSpindleRpm` | The fastest you let it turn. Only used the first time: change it on the machine page after that |
| `lengthToleranceMm` | How far a length may be off and still be the same |
| `largeOverMm` | Over this diameter, a new tool starts as Large and keeps the pockets beside it empty. Check your machine's manual |
| `programMeasuresUpToMm` | `0`: every tool is touched off by hand. Read the warning below |

**Leave `programMeasuresUpToMm` at 0 unless your programs really measure new tools.** Above 0, the
list says "Load" instead of "Load and touch off" for the tools it thinks your program measures. If
your program doesn't, a tool could run with the wrong length. The rule is in
`src/lib/changeover/program-measures.ts`, and your post has to follow the same one.

## fusion

Only for a library that needs cleaning up. All four are lists of pairs and can stay empty.

| Setting | What it is |
|---|---|
| `vendorAliases` | A maker's name as it's misspelled in Fusion → how it should read |
| `numberKeepers` | A tool number two tools share → the guid of the one that keeps it |
| `guidAliases` | A tool's new guid → the one it had, when it was deleted and added back |
| `leaveOut` | A tool's guid → why the import leaves it out |

## feeds

QuickTool comes with no feeds and speeds. Put in your own, or leave these `null` and type each
tool's numbers on its page.

| Setting | What it is |
|---|---|
| `plungeMmPerMin` | The plunge feed a new line starts with, for everything but drills |
| `smallPockets` | `underTimesDiameter`: a pocket narrower than this many cutter diameters is small. `shareOfFinishingFeed`: how much of the finishing feed it gets |
| `startingPoints` | What the **Suggest** button fills in, for each material and kind of cut |

This shows the layout. **The numbers are made up: don't cut with them.**

```json
"feeds": {
  "plungeMmPerMin": 1000,
  "smallPockets": { "underTimesDiameter": 1.5, "shareOfFinishingFeed": 0.6 },
  "startingPoints": {
    "Ferrous": {
      "rough": { "surfaceMPerMin": 100, "feedShareOfDiameter": 0.004, "stepover": 0.1 }
    }
  }
}
```

The materials are `Non-Ferrous`, `Ferrous` and `Stainless`. The kinds are `rough`, `slot` and
`finish`. `feedShareOfDiameter` is the feed per tooth as a share of the cutter's diameter: 0.004 is
0.04 mm on a 10 mm cutter.
