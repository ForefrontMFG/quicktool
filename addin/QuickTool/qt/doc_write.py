"""Prepare's write step: the only code in the add-in that changes a document.

It writes tool numbers (and H / D / compensation that were typed over) and
nothing else. Every edit is checked against what was read before the first
one is written, and when Fusion refuses one, the ones before it are put back.
It doesn't save the document.

scripts/prepare-fusion.ts sends this file's text to Fusion too, so it only
imports adsk and json.
"""

import adsk.core
import adsk.cam
import json

OFFSET_PARAMETERS = ["tool_lengthOffset", "tool_diameterOffset", "tool_compensationOffset"]

# T1 is the probe, and the control has offsets for 200 tools.
FIRST_NUMBER, LAST_NUMBER = 2, 200


def _is_tool_number(n):
    return type(n) is int and FIRST_NUMBER <= n <= LAST_NUMBER


def _set(lib, index, expressions):
    """Write one tool's expressions. True when Fusion took them."""
    try:
        t = lib.item(index)
        for name, expression in expressions.items():
            it = t.parameters.itemByName(name)
            if it:
                it.expression = expression
        return bool(lib.update(t, False))
    except Exception:
        return False


def _holds(lib, index, guid, expressions):
    """The document has these expressions on this tool."""
    try:
        t = lib.item(index)
        if json.loads(t.toJson()).get("guid") != guid:
            return False
        if int(t.parameters.itemByName("tool_number").value.value) != int(expressions["tool_number"]):
            return False
        return all(t.parameters.itemByName(name).expression == e for name, e in expressions.items())
    except Exception:
        return False


def apply_edits(document_name, document_id, edits):
    """{"done": [{"index", "updated"}]}, or {"error"} with nothing changed."""
    doc = adsk.core.Application.get().activeDocument
    if doc is None or doc.name != document_name:
        return {"error": "The open document isn't " + document_name + ". Nothing written."}
    if document_id:
        try:
            open_id = doc.dataFile.id
        except Exception:
            open_id = None
        if open_id != document_id:
            return {"error": "Another document called " + document_name + " is open. Nothing written."}
    cam = None
    for i in range(doc.products.count):
        cam = cam or adsk.cam.CAM.cast(doc.products.item(i))
    if cam is None:
        return {"error": "The open document has no Manufacture (CAM) data. Nothing written."}
    lib = cam.documentToolLibrary

    writes, guids = [], {}
    for e in edits:
        if not _is_tool_number(e["to"]):
            return {"error": "T" + str(e["to"]) + " isn't a tool number Prepare can write. Nothing written."}
        if e["index"] >= lib.count:
            return {"error": "The document's tools changed since the read. Nothing written."}
        t = lib.item(e["index"])
        p = t.parameters
        number = int(p.itemByName("tool_number").value.value)
        if json.loads(t.toJson()).get("guid") != e["guid"] or number != e["from"]:
            return {"error": "The document's tools changed since the read. Nothing written."}
        new = {"tool_number": str(e["to"])}
        if e["fixOffsets"]:
            new.update({name: "tool_number" for name in OFFSET_PARAMETERS if p.itemByName(name)})
        old = {name: p.itemByName(name).expression for name in new}
        writes.append((e["index"], new, old))
        guids[e["index"]] = e["guid"]

    for k, (index, new, _) in enumerate(writes):
        if _set(lib, index, new):
            continue
        # Put back this one too, in case it landed before Fusion complained.
        for i, _, old in reversed(writes[:k + 1]):
            if json.loads(lib.item(i).toJson()).get("guid") == guids[i]:
                _set(lib, i, old)
        # What the document says now, not what the updates returned.
        if all(_holds(lib, i, guids[i], old) for i, _, old in writes):
            return {"error": "Fusion refused a tool number, so the numbers were put back."}
        return {"done": [{"index": i, "updated": _holds(lib, i, guids[i], new)} for i, new, _ in writes]}
    return {"done": [{"index": i, "updated": True} for i, _, _ in writes]}
