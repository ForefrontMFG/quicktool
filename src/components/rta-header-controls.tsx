"use client";

import { useState } from "react";
import { RtaEditForm, type RtaEditChoices, type RtaEditData } from "@/components/rta-edit-form";
import { useSave } from "@/components/use-save";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/input";

/** "Edit" and "Print tag", at the top of an RTA's page. Only a tool with an RTA # has a tag. */
export function RtaHeaderControls({ edit, choices, hasTag, tagProblem, tagNote, tagVersion }: { edit: RtaEditData; choices: RtaEditChoices; hasTag: boolean; tagProblem: string | null; tagNote: string | null; tagVersion: string }) {
  const { id: rtaId, name } = edit;
  const [open, setOpen] = useState<"edit" | "tag" | null>(null);
  const [printed, setPrinted] = useState(false);
  const { save, pending, error } = useSave();

  async function print() {
    setPrinted(false);
    if (await save("POST", `/api/rtas/${rtaId}/tag`)) setPrinted(true);
  }

  return (
    <div className="mt-3">
      {open === null && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setOpen("edit")}>
            Edit
          </Button>
          {hasTag && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setPrinted(false);
                setOpen("tag");
              }}
            >
              Print tag
            </Button>
          )}
        </div>
      )}
      {open === "edit" && <RtaEditForm rta={edit} choices={choices} onClose={() => setOpen(null)} />}
      {open === "tag" &&
        (tagProblem ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{tagProblem}</span>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>
        ) : (
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn per request by the print helper */}
            <img src={`/api/rtas/${rtaId}/tag?v=${encodeURIComponent(tagVersion)}`} alt={`The tag for ${name}`} width={464} height={181} className="rounded border border-line bg-white" />
            {tagNote && <p className="mt-2 max-w-xl text-sm text-warning">{tagNote}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button disabled={pending} onClick={() => void print()}>
                {pending ? "Printing…" : "Print on the QL-600"}
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setOpen(null)}>
                Close
              </Button>
              {printed && !pending && <span className="text-sm text-ink-soft">Sent to the QL-600.</span>}
            </div>
          </div>
        ))}
      <FieldError>{error ?? undefined}</FieldError>
    </div>
  );
}
