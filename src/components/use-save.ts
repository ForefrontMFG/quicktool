"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Sends one change to the app and reloads the page's data; `error` is what it answered when it refused, or `lost` without an answer. */
export function useSave(lost = "That didn't save.") {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save<T = { ok: true }>(method: "POST" | "PUT" | "DELETE", url: string, body?: object): Promise<T | null> {
    setPending(true);
    setError(null);
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
    }).catch(() => null);
    const reply = await res?.json().catch(() => null);
    setPending(false);
    if (!res?.ok) {
      setError(typeof reply?.error === "string" ? reply.error : lost);
      return null;
    }
    router.refresh();
    return reply as T;
  }

  return { save, pending, error };
}
