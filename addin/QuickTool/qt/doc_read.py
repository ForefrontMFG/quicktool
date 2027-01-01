"""Reads the open document's setups and tools. Never changes anything.

Shared: the panel imports it, and scripts/check-fusion.ts and
scripts/prepare-fusion.ts send this file's text to Fusion through the MCP
server. So it only imports adsk and json, and nothing in it writes.
"""

import adsk.core
import adsk.cam
import json


class DocError(Exception):
    """Something the person can fix: shown to them as it is."""


def open_cam():
    """The open document and its Manufacture data."""
    doc = adsk.core.Application.get().activeDocument
    cam = None
    if doc:
        # itemByProductType raises on a document that was never opened in Manufacture.
        for i in range(doc.products.count):
            cam = cam or adsk.cam.CAM.cast(doc.products.item(i))
    if cam is None:
        raise DocError("The open document has no Manufacture (CAM) data.")
    return doc, cam


def document_id(doc):
    """Fusion's permanent id for the document, the same in every version; None
    until it's saved. Names repeat (two copies of a template) and change."""
    try:
        return doc.dataFile.id or None
    except Exception:
        return None


def read_setups():
    """The document and its setup names, in order, each name once."""
    doc, cam = open_cam()
    names = []
    for i in range(cam.setups.count):
        name = cam.setups.item(i).name
        if name not in names:
            names.append(name)
    return {"documentName": doc.name, "documentId": document_id(doc), "setups": names}


def read_check(wanted):
    """Check: each distinct tool the wanted setups use (all setups when empty).

    allOperations includes operations in folders and patterns (the old Tool
    Swap found a tool used only inside a pattern otherwise went missing).
    """
    doc, cam = open_cam()
    tools = {}
    setups = []
    for i in range(cam.setups.count):
        setup = cam.setups.item(i)
        if wanted and setup.name not in wanted:
            continue
        setups.append(setup.name)
        ops = setup.allOperations
        for k in range(ops.count):
            op = ops.item(k)
            tool = getattr(op, "tool", None)
            if tool is None:
                continue
            j = tool.toJson()
            entry = tools.setdefault(j, {"tool": json.loads(j), "setups": [], "operations": 0})
            entry["operations"] += 1
            if setup.name not in entry["setups"]:
                entry["setups"].append(setup.name)
    missing = [name for name in wanted if name not in setups]
    if missing:
        raise DocError("The document has no setup " + ", ".join('"' + m + '"' for m in missing) + " any more.")
    return {"documentName": doc.name, "documentId": document_id(doc), "setups": setups, "tools": list(tools.values())}


def read_library():
    """Prepare: every tool in the document's tool library, with its numbers,
    its H / D expressions, the setups using it, and its JSON."""
    doc, cam = open_cam()
    lib = cam.documentToolLibrary
    tools = []
    for i in range(lib.count):
        t = lib.item(i)
        p = t.parameters

        def expr(name):
            it = p.itemByName(name)
            return it.expression if it else "tool_number"

        setups = []
        for op in lib.operationsByTool(t):
            name = op.parentSetup.name
            if name not in setups:
                setups.append(name)
        j = t.toJson()
        tools.append({
            "index": i,
            "guid": json.loads(j).get("guid", ""),
            "description": p.itemByName("tool_description").value.value,
            "toolNumber": int(p.itemByName("tool_number").value.value),
            "lengthOffsetExpr": expr("tool_lengthOffset"),
            "diameterOffsetExpr": expr("tool_diameterOffset"),
            "compensationOffsetExpr": expr("tool_compensationOffset"),
            "setups": setups,
            "json": j,
        })
    return {
        "documentName": doc.name,
        "documentId": document_id(doc),
        "isModified": doc.isModified,
        "setups": [cam.setups.item(i).name for i in range(cam.setups.count)],
        "tools": tools,
    }
