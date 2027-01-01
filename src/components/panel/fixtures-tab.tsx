"use client";

import { useEffect, useState } from "react";
import { Heading, Message, errorText } from "@/components/panel/parts";
import { askFusion } from "@/lib/panel/bridge";

// Starts QuickStack's own commands; the work happens in their windows.
// The ids are allowed by name in addin/QuickTool/qt/panel.py.

const COMMANDS = [
  { id: "QuickStack_NewJob", name: "New Job", hint: "From a file or the open design" },
  { id: "QuickStack_Orient", name: "Build Job", hint: "Orient the part, pick stacks, size stock" },
  { id: "QuickStack_AdjustStock", name: "Adjust Stock", hint: "Change the stock size or stack" },
  { id: "QuickStack_SoftJaws", name: "Soft Jaws", hint: "The part's outline into the jaws" },
  { id: "QuickStack_Studs", name: "Add Studs", hint: "Stud holes into a fixture, 52 or 96 mm" },
];

export function FixturesTab() {
  const [available, setAvailable] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    askFusion<{ available: string[] }>("fixtureCommands").then(
      (r) => live && setAvailable(r.available),
      (e) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  async function run(id: string) {
    setError(null);
    try {
      await askFusion("runFixtureCommand", { id });
      await askFusion("fold", { folded: true }); // room for QuickStack's window; not when it didn't start
    } catch (e) {
      setError(errorText(e));
    }
  }

  const commands = COMMANDS.filter((c) => available?.includes(c.id));

  return (
    <>
      <Heading title="QuickStack">Each button opens its QuickStack window.</Heading>
      {error && (
        <Message tone="danger">
          <p>{error}</p>
        </Message>
      )}
      {available && commands.length === 0 && (
        <Message tone="warning">
          <p>QuickStack isn&apos;t running. Start it in Utilities &gt; Scripts and Add-Ins.</p>
        </Message>
      )}
      {commands.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-control)] border border-line bg-surface">
          {commands.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => void run(c.id)}
                className="block w-full px-3 py-2 text-left hover:bg-surface-sunk focus-visible:bg-surface-sunk focus-visible:outline-none"
              >
                <span className="block text-sm font-medium text-ink">{c.name}</span>
                <span className="block text-xs text-ink-soft">{c.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
