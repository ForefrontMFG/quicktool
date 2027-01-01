// The panel page ↔ the Fusion add-in (addin/QuickTool/qt/panel.py).
// Fusion puts `adsk` on the window a moment after the page loads; in an
// ordinary browser it never arrives, and the panel says so.

type FusionWindow = {
  adsk?: { fusionSendData(action: string, data: string): Promise<string> };
  fusionJavaScriptHandler?: { handle(action: string, data: string): string };
};

const WAIT_MS = 5_000;

const win = () => window as unknown as FusionWindow;

let waiting: Promise<boolean> | null = null;

/** True once Fusion is there; false after five seconds without it. */
export function fusionReady(): Promise<boolean> {
  waiting ??= new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      if (win().adsk) resolve(true);
      else if (Date.now() - started > WAIT_MS) {
        waiting = null;
        resolve(false);
      } else setTimeout(look, 100);
    };
    look();
  });
  return waiting;
}

/** The add-in's reply: what it found, or an error written for the person. */
export function parseReply<T>(raw: string): T {
  let reply: { ok?: boolean; data?: T; error?: string };
  try {
    reply = JSON.parse(raw);
  } catch {
    throw new Error("Fusion didn't answer. Try again.");
  }
  if (!reply.ok) throw new Error(reply.error ?? "Fusion couldn't do that.");
  return reply.data as T;
}

export async function askFusion<T>(action: string, data: unknown = {}): Promise<T> {
  if (!(await fusionReady())) throw new Error("This only works inside Fusion.");
  return parseReply<T>(await win().adsk!.fusionSendData(action, JSON.stringify(data)));
}

/** Called when Fusion's active document or workspace changes. Returns the undo. */
export function onFusionChange(callback: () => void): () => void {
  const handler = {
    handle: (action: string) => {
      if (action === "documentChanged") callback();
      return "OK"; // Fusion takes an empty answer as a failure
    },
  };
  win().fusionJavaScriptHandler = handler;
  return () => {
    if (win().fusionJavaScriptHandler === handler) delete win().fusionJavaScriptHandler;
  };
}

/** The tooling app's API, with its error message as the error. */
export async function askApp<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("The tooling app isn't answering.");
  }
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(typeof out?.error === "string" ? out.error : `The tooling app said ${res.status}.`);
  return out as T;
}
