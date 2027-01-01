"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ZodError } from "zod";
import { CutDepths, type DepthLook } from "@/components/panel/cut-depths";
import { PlanView } from "@/components/panel/plan-view";
import { Heading, Message, OlderOpen, errorText } from "@/components/panel/parts";
import { Button } from "@/components/ui/button";
import type { AddInPlan } from "@/lib/changeover/addin";
import { CONFIRMED } from "@/lib/changeover/job-tools";
import type { AlreadyIn, NotIn } from "@/lib/changeover/types";
import { checkRequest, type CheckRead } from "@/lib/changeover/check-request";
import { askApp, askFusion, onFusionChange } from "@/lib/panel/bridge";
import { parseDepths } from "@/lib/panel/cut-depths";

// Tool swap for the open document: pick setups and Check, or carry on with
// the changeover the document already has. One thing runs at a time; a
// document switch meanwhile waits until it's finished.

type Doc = { documentName: string; documentId: string | null; setups: string[] };
type Loaded = Doc & { plan: AddInPlan | null; olderOpen: number };

/** What the last action said, and the document it was about. */
export type Notice = { tone: "success" | "warning" | "danger"; lines: string[] };
/** What the person says about job tools in the machine, for the next Check. */
export type Say = { alreadyIn?: AlreadyIn[]; notIn?: NotIn[] };
export type Act = (label: string, work: () => Promise<Notice | null>) => Promise<void>;

const REFRESH_MS = 15_000;
const UNSAVED_REFRESH_MS = 5_000;
const key = (documentId: string) => `qt.setups.${documentId}`;

/** The setups ticked last time for this document, else all of them. */
function rememberedSetups({ documentId, setups }: Doc): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key(documentId ?? "")) ?? "null");
    const still = Array.isArray(saved) ? setups.filter((s) => saved.includes(s)) : [];
    return still.length > 0 ? still : setups;
  } catch {
    return setups;
  }
}

const isOpen = (plan: AddInPlan) => plan.status !== "DONE" && plan.status !== "CANCELLED";

export function ToolSwapTab({ openPage }: { openPage: (path: string) => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<(Notice & { documentName: string }) | null>(null);
  const [depths, setDepths] = useState<DepthLook | null>(null);
  const working = useRef(false);
  const reloadAfter = useRef(false);
  // Only the newest load counts: the document can change while one is running.
  const latest = useRef(0);
  const shown = useRef<Doc | null>(null);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const doc = await askFusion<Doc>("setups");
      const open = doc.documentId
        ? await askApp<{ plan: AddInPlan | null; olderOpen: number }>("GET", `/api/v1/plans?${new URLSearchParams({ documentId: doc.documentId, name: doc.documentName })}`)
        : { plan: null, olderOpen: 0 };
      if (mine !== latest.current) return;
      setLoaded({ ...doc, ...open });
      // The same document keeps the ticks on screen; a setup added since starts ticked.
      const before = shown.current;
      shown.current = doc;
      if (before && before.documentId === doc.documentId) {
        setPicked((now) => doc.setups.filter((s) => now.includes(s) || !before.setups.includes(s)));
      } else {
        setPicked(rememberedSetups(doc));
      }
      setError(null);
    } catch (e) {
      if (mine !== latest.current) return;
      setLoaded(null);
      setError(errorText(e));
    }
  }, []);

  const load = useCallback(async () => {
    if (working.current) reloadAfter.current = true;
    else await reload();
  }, [reload]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const off = onFusionChange(() => {
      // Old news after a switch, unless something went wrong.
      if (!working.current) setNotice((n) => (n?.tone === "danger" ? n : null));
      void load();
    });
    return () => {
      clearTimeout(first);
      off();
    };
  }, [load]);

  // The plan also changes outside the panel: the poller ticks lines off, and
  // its page in the browser can start, finish or cancel it.
  const planId = loaded?.plan?.id;
  const refreshPlan = useCallback(
    async (id: string, whenOver: () => Promise<void>) => {
      const plan = await askApp<AddInPlan>("GET", `/api/v1/plans/${id}`);
      if (isOpen(plan)) setLoaded((l) => (l && l.plan?.id === id ? { ...l, plan } : l));
      else await whenOver(); // the document may have an older one open
    },
    [],
  );
  useEffect(() => {
    if (!planId) return;
    const t = setInterval(() => {
      if (!working.current) refreshPlan(planId, load).then(() => setError(null), (e) => setError(errorText(e)));
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [planId, refreshPlan, load]);

  // A first save can be uploading for a while before the document has its id.
  const unsaved = loaded !== null && loaded.documentId === null;
  useEffect(() => {
    if (!unsaved) return;
    const t = setInterval(() => void load(), UNSAVED_REFRESH_MS);
    return () => clearInterval(t);
  }, [unsaved, load]);

  const documentName = loaded?.documentName ?? "";
  const act: Act = async (label, work) => {
    if (working.current) return;
    working.current = true;
    latest.current++; // a load already running would show the plan as it was
    setBusy(label);
    setNotice(null);
    const say = (n: Notice | null) => setNotice(n && { ...n, documentName });
    try {
      say(await work());
    } catch (e) {
      say({ tone: "danger", lines: [errorText(e)] });
    } finally {
      // Show what's true now before anything else can be pressed.
      reloadAfter.current = false;
      await reload();
      working.current = false;
      setBusy(null);
      if (reloadAfter.current) {
        reloadAfter.current = false;
        void reload();
      }
    }
  };

  /** Never throws: the depths are extra, and a check or Prepare goes on without them. */
  const readDepths = async (documentId: string, setups: string[]) => {
    const at = new Date().toISOString();
    try {
      const read = parseDepths(await askFusion<unknown>("depths", { setups }));
      setDepths(read.documentId === documentId ? { documentId, setups, at, read } : null);
    } catch (e) {
      setDepths({ documentId, setups, at, error: e instanceof ZodError ? "Fusion's answer didn't make sense." : errorText(e) });
    }
  };

  const check = (on: Loaded, setups: string[], replaces?: string, say: Say = {}) =>
    act("Checking…", async () => {
      if (!on.documentId) return { tone: "warning", lines: ["Save this document in Fusion first, so the changeover stays with it."] };
      const read = await askFusion<CheckRead>("check", { setups });
      if (read.documentId !== on.documentId) {
        return { tone: "warning", lines: [`"${read.documentName}" is the open document now, so nothing was checked.`] };
      }
      const body = checkRequest(read);
      // Read first, so a failed read doesn't lose the draft. Its numbers have to be free before the new plan picks.
      if (replaces) await askApp("POST", `/api/plans/${replaces}/status`, { action: "cancelDraft" });
      const made = await askApp<AddInPlan>("POST", "/api/v1/plans", { ...body, ...say });
      localStorage.setItem(key(on.documentId), JSON.stringify(setups));
      await readDepths(on.documentId, read.setups); // as the plan has them
      const lines = [];
      const refused = (say.alreadyIn ?? []).filter((a) => !made.tools.some((t) => t.toolNumber === a.toolNumber && t.documentToolNumber === a.toolNumber && t.notes.includes(CONFIRMED)));
      if (refused.length > 0) lines.push(`${refused.map((a) => `T${a.toolNumber}`).join(", ")} changed in Fusion or on the machine since you looked, or the machine isn't being read, so nothing was confirmed there. Look again.`);
      return lines.length > 0 ? { tone: "warning", lines } : null;
    });

  const messages = (
    <>
      {error && (
        <Message tone="danger">
          <p>{error}</p>
        </Message>
      )}
      {notice && (
        <Message tone={notice.tone}>
          {notice.documentName !== documentName && notice.documentName !== "" && <p className="font-semibold">{notice.documentName}:</p>}
          {notice.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </Message>
      )}
    </>
  );

  if (loaded?.plan) {
    const { plan, documentId } = loaded;
    const depthsAgain = async () => {
      if (documentId) await readDepths(documentId, plan.setups);
    };
    return (
      <PlanView
        key={plan.id}
        plan={plan}
        olderOpen={loaded.olderOpen}
        busy={busy}
        act={act}
        openPage={openPage}
        onCheckAgain={(say) => void check(loaded, plan.setups, plan.id, say)}
        readDepths={depthsAgain}
        depths={
          <CutDepths
            look={depths?.documentId === documentId && depths.setups.join("\n") === plan.setups.join("\n") ? depths : null}
            plan={plan}
            busy={busy !== null}
            onCheck={() => void act("Reading the depths…", async () => (await depthsAgain(), null))}
          />
        }
      >
        {messages}
      </PlanView>
    );
  }

  return (
    <>
      <Heading title="Tool swap">{loaded?.documentName ?? "Check a job's tools against the machine."}</Heading>
      {messages}
      <OlderOpen count={loaded?.olderOpen ?? 0} openPage={openPage} />
      {loaded && !loaded.documentId && <p className="mb-3 text-sm text-ink-soft">Save this document in Fusion to check its tools.</p>}
      {loaded?.documentId && loaded.setups.length === 0 && <p className="mb-3 text-sm text-ink-soft">This document has no setups yet.</p>}
      {loaded?.documentId && loaded.setups.length > 0 && (
        <fieldset disabled={busy !== null} className="mb-3">
          <legend className="mb-1 text-xs font-semibold text-ink-soft">Setups to run</legend>
          <ul className="divide-y divide-line rounded-[var(--radius-control)] border border-line bg-surface">
            {loaded.setups.map((s) => (
              <li key={s}>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--accent)]"
                    checked={picked.includes(s)}
                    onChange={(e) => setPicked(loaded.setups.filter((x) => (x === s ? e.target.checked : picked.includes(x))))}
                  />
                  <span className="min-w-0 break-words">{s}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <div className="flex gap-2">
        {loaded?.documentId && loaded.setups.length > 0 && (
          <Button size="sm" className="flex-1" disabled={busy !== null || picked.length === 0} onClick={() => void check(loaded, picked)}>
            {busy ?? "Check tools"}
          </Button>
        )}
        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void load()}>
          Refresh
        </Button>
      </div>
    </>
  );
}
