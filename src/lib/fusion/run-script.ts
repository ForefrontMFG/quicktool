// Runs a Python script inside Fusion through the Fusion-Essentials MCP server
// (`sys_execute_script`) and parses the JSON it prints.

const MCP_URL = process.env.FUSION_MCP_URL ?? "http://127.0.0.1:37182/mcp";

/** Fusion isn't open, or its MCP server isn't running: nothing to fix in the app. */
export class FusionNotReachable extends Error {}

const HELLO_MS = 20_000;

// Under the 5 minutes after which Node's fetch gives up by itself. Giving up doesn't stop the script in Fusion.
async function post(body: unknown, sessionId?: string, timeoutMs = 280_000): Promise<Response> {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`MCP ${res.status}: ${await res.text()}`);
  return res;
}

/**
 * Read-only unless `write` says otherwise. Two things write: Prepare's write step
 * (a document's own tools) and sending feeds and speeds (the presets in Standard Tools).
 */
export async function runFusionScript<T>(script: string, opts: { write?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const init = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "quicktool", version: "0.1" } },
  }, undefined, HELLO_MS).catch((err: unknown) => {
    if (err instanceof TypeError) throw new FusionNotReachable("Fusion isn't answering. Open Fusion on this computer and try again.");
    throw err;
  });
  const sessionId = init.headers.get("Mcp-Session-Id") ?? undefined;
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, sessionId, HELLO_MS);
  const res = await post(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sys_execute_script", arguments: { script, read_only: !opts.write } } },
    sessionId,
    opts.timeoutMs,
  );
  const reply = (await res.json()) as { error?: unknown; result?: { isError?: boolean; content: { text?: string }[] } };
  if (reply.error || reply.result?.isError) throw new Error(`Fusion script failed: ${JSON.stringify(reply.error ?? reply.result)}`);
  const out = JSON.parse(reply.result!.content.map((c) => c.text ?? "").join(""));
  if (out.error) throw new Error(out.error);
  return out as T;
}
