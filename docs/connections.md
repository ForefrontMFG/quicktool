# Connecting a machine

QuickTool needs one thing from a machine: its tool table. For each tool number, that's the pocket
it's in and its length. Everything here only reads.

| `connection` | For |
|---|---|
| `none` | No machine. The library and changeovers still work, but nothing ticks off by itself |
| `haas-mtconnect` | A Haas with the Next Generation Control ([haas.md](haas.md)) |
| `csv` | Any machine that can export its tool table, or that you can read with your own script |

## CSV

Set `connection` to `"csv"` and `MACHINE_HOST` to the file's path.

```csv
tool,pocket,length_mm,length_wear_mm,diameter_mm
1,spindle,152.4,0,0
2,1,98.215,0,0
3,,110.02,0,0
```

- **A row for every tool number** up to `highestTool` in your settings, also the ones that aren't in the
  machine. If one is left out, QuickTool refuses the file. (The add-in's quick check doesn't need
  them all.)
- **Needed:** `tool`, `pocket`, `length_mm`.
- **Optional:** `length_wear_mm`, `diameter_mm`, `diameter_wear_mm`, `measured_diameter_mm`, `type`.
- **pocket:** a number, `spindle`, or empty when the tool isn't in the changer.
- **length_mm:** `0` when the tool has no length. An empty one is refused, because a missing length
  isn't the same as none.
- **A file older than 12 hours is refused.** It doesn't say what's in the machine now.

Have your script write a new file and then rename it over the old one, so QuickTool never reads
half a file.

## Your own

1. Write a file next to the others in `src/lib/machine-connections` that exports a
   `MachineConnection` (`types.ts`): a label, a usual port, and `read`, which returns the whole
   tool table once.
2. Add it to `CONNECTIONS` in `index.ts`.
3. Add its name to `connection` in `src/lib/config.ts`.

Four rules keep it safe:

- **Only read.** Nothing in QuickTool should write to a control.
- **Throw when the table isn't whole.** If one length can't be read, throw. Reading it as 0 would
  look like the tool was cleared, and then touched off again when the number came back.
- **Return every tool number, every time.** QuickTool notices a touch-off by comparing with the last
  reading, so it can't notice one on a tool that wasn't in it.
- **Use millimetres.** Convert in your connection if the control reports inches.

Before you trust it, compare every pocket, tool number and length with the control's own screen.
Include the tool in the spindle and one that isn't in the changer.

The add-in's quick check has its own readers, in `addin/QuickTool/qt/quick_check.py`. Add yours
there too if you want it to work without the app.

If you get another control working, a pull request is welcome.
