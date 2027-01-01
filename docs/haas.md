# Connecting a Haas

These notes come from one mill with Haas's Next Generation Control (NGC). Compare everything with
your own control's screen before you trust it.

## Setting it up

1. Connect the control to your network and give it an address that doesn't change.
2. Open `http://<the machine's address>:8082/current` in a browser. You should see a page of XML.
3. In `quicktool.config.json`, set `connection` to `"haas-mtconnect"`.
4. In `.env`, set `MACHINE_HOST` to the address.

For the quick check, type the same address in the panel.

If the page doesn't open, check that MTConnect is on and that no firewall is in the way.

## What it reads (MTConnect, port 8082)

MTConnect only reads. It can't change anything on the control.

The tool table comes as lists in `/current`, separated by commas, with one value for each tool
number. They're found by `dataItemId`:

| `dataItemId` | What it is |
|---|---|
| `toolid` | Tool numbers |
| `pocket` | The pocket. `0` is the spindle, `-101` isn't in the changer |
| `tooltype` | The type in the tool table |
| `lengthgeo`, `lengthwear` | Length offset and its wear |
| `diamgeo`, `diamwear` | Diameter offset and its wear |
| `actualdiam` | Measured diameter |
| `avail`, `mode`, `rstat`, `ncprog` | Whether it's on, its mode, whether it's running, and the program |

Things to know:

- **Check each item against the screen.** The tool table matched ours, but some other lists that
  look just like it didn't.
- **Lengths came in millimetres** from a control that runs in metric. If yours runs in inches,
  compare a few lengths before you trust any.
- **`UNAVAILABLE` isn't 0.** QuickTool refuses a reading with a missing length.
- **A touch-off that gives exactly the same length doesn't show.** There's an "It's touched off"
  button for that.

## Large and heavy tools

QuickTool can mark a tool as Large or Heavy, reminds you at a changeover, and checks the pockets
beside a large one. On the Haas the mark belongs to the pocket: **Current Commands > Tools > Tool
Table**, highlight the pocket, and press **L** or **H**.

We found no documented way to read or set that mark from outside, so you have to do it at the
control. Loading an offsets file isn't a good way around it: with Setting 155 on, the file replaces
the whole pocket table, and an old file could send the changer to the wrong pocket.

## Machine Data Collection (port 5051)

QuickTool doesn't use this. These are notes for anyone who wants to read more than the tool table.

- Setting 143 turns it on and sets the port. 5051 is the usual one.
- It's a plain text connection. `?Q600 <number>` asks for a macro variable.
- **It can also write, and it has no password.** Anyone who can reach the port can change macro
  variables. Only let the one computer that needs it through.
- **Use one program at a time.** The control sends every answer to every connection.
- **After a network problem** it can accept connections and never answer. Resetting the control
  didn't help. Setting 143 to `0` and then back to `5051` did.
- **Very large and very small numbers come with an exponent,** such as `1.0E7`. The power-on timer
  gets there after about 116 days of power-on time, so read numbers as floating point.

## An idea: a tool check at the start of a program

The shop QuickTool comes from has this on its own mill. **It isn't part of QuickTool**, because it
moves the machine and writes to the control. This is only how it works, for anyone who wants to
design their own.

1. **A watcher on a computer** follows the control over port 5051. It notices when a tool touches
   the tool setter, and when someone presses the tool release button.
2. **It keeps a mark for each tool** in macro variables: touched off, and not released by hand
   since. Releasing a tool clears its mark.
3. **The post adds a check** before anything moves. A small tool without a mark is measured there. A
   big flat one stops the program and asks you to touch it off, because its cutting edge might not
   be over the setter.
4. **The program compares each length** with what Fusion expects and stops if it's too short or too
   long.

What we learned:

- **When in doubt, clear the mark.** If the watcher missed anything, such as a tool change while it
  was off, every mark goes.
- **The program has to know the watcher is running.** Ours copies the control's own timer into a
  macro variable every 2 seconds, and the program stops if that copy is old.
- **Stop look-ahead** (`G103 P1`) before you read those variables. Otherwise the control reads them
  early.
- **Put a decimal point on every number.** On a control set up that way, `112` is read as 112
  thousandths and `112.` as 112.
- **Check that your macro variables are free.** Probing macros use many of them.
- **Compare the code** from your old and new post on test jobs before you run anything, and prove it
  out on the machine with nothing to hit.

If you build one, `src/lib/changeover/checked.ts` is where QuickTool can use its marks, and
`programMeasuresUpToMm` in the [settings](configuration.md) says which tools your programs measure.
