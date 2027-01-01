"""Puts feeds and speeds into the presets of tools in a Fusion library.

Runs inside Fusion (src/lib/feeds/send.ts sends this text with a job). It changes
presets and nothing else: every library is read back after saving, and one that
differs anywhere else is put back the way it was.
"""

import json


class Refused(Exception):
    """Nothing in this library was changed; the message is for the person."""


def tools_of(lib):
    """The library's tools as Fusion's JSON, by guid. A Tool only lives as long as the library it came from."""
    out = {}
    for i in range(lib.count):
        tool = json.loads(lib.item(i).toJson())
        if tool["guid"] in out:
            raise Refused("It has the same tool twice.")
        out[tool["guid"]] = tool
    return out


def presets_of(tool):
    return (tool.get("start-values") or {}).get("presets") or []


def same(a, b):
    """The same apart from rounding: Fusion saves fewer digits than it works with."""
    if isinstance(a, dict) and isinstance(b, dict):
        return set(a) == set(b) and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) <= 1e-6 * max(1, abs(a), abs(b))
    return a == b


def same_preset(a, b):
    """Changing one preset can drop how its neighbours were typed ("600 fpm"); their numbers stay, and the app has the rest."""
    numbers = [{k: v for k, v in (p or {}).items() if k != "expressions"} for p in (a, b)]
    return same(*numbers)


def without_presets(tool):
    start = {k: v for k, v in (tool.get("start-values") or {}).items() if k != "presets"}
    return {**tool, "start-values": start}


def set_values(preset, values):
    parameters = preset.parameters
    for name, expression in values:
        parameter = parameters.itemByName(name)
        if parameter is None:
            raise Refused("Fusion has no %s on this tool." % name)
        parameter.expression = expression


def change_tool(tool, want):
    """Changes one tool's presets. Returns the new presets' guids by line."""
    presets = tool.presets

    def index(guid):
        for i in range(presets.count):
            if presets.item(i).id == guid:
                return i
        raise Refused("A preset isn't there any more.")

    added = {}
    for c in want["change"]:
        preset = presets.item(index(c["guid"]))
        preset.name = c["name"]
        set_values(preset, c["values"])
    for a in want["add"]:
        preset = presets.add()
        preset.name = a["name"]
        set_values(preset, a["values"])
        added[a["line"]] = preset.id
    # Last: Fusion stops the whole script when a tool would have no preset left.
    for guid in want["remove"]:
        if not presets.remove(index(guid)):
            raise Refused("Fusion didn't delete a preset.")
    return added


def problem_after(before, after, wants):
    """What's wrong with a library that was saved, or None."""
    if set(before) != set(after):
        return "the tools aren't the same ones"
    for guid, tool in before.items():
        if guid not in wants:
            if not same(after[guid], tool):
                return "another tool changed: %s" % tool.get("description")
            continue
        want = wants[guid]
        if not same(without_presets(after[guid]), without_presets(tool)):
            return "more than the presets changed: %s" % tool.get("description")
        now = {p["guid"]: p for p in presets_of(after[guid])}
        touched = {c["guid"] for c in want["change"]} | set(want["remove"])
        for p in presets_of(tool):
            if p["guid"] not in touched and not same_preset(now.get(p["guid"]), p):
                return "another preset changed: %s" % tool.get("description")
        if len(now) != len(presets_of(tool)) - len(want["remove"]) + len(want["add"]) or any(g in now for g in want["remove"]):
            return "the presets aren't the ones asked for: %s" % tool.get("description")
    return None


def write_library(libs, url, job):
    wants = {t["guid"]: t for t in job["tools"]}
    original = libs.toolLibraryAtURL(url)
    if original is None:
        raise Refused("The library isn't there any more.")
    before = tools_of(original)
    for guid, want in wants.items():
        if len(want["expect"]) + len(want["add"]) <= len(want["remove"]):
            raise Refused("A tool in Fusion needs at least one preset.")
        if guid not in before:
            raise Refused("A tool isn't there any more.")
        if presets_of(before[guid]) != want["expect"]:
            raise Refused("The presets of %s changed since they were read." % before[guid].get("description"))

    lib = libs.toolLibraryAtURL(url)
    added = {}
    for i in range(lib.count):
        tool = lib.item(i)
        guid = json.loads(tool.toJson())["guid"]
        if guid in wants:
            added.update(change_tool(tool, wants[guid]))
    if not libs.updateToolLibrary(url, lib):
        raise Refused("Fusion didn't save the library.")

    after = tools_of(libs.toolLibraryAtURL(url))
    problem = problem_after(before, after, wants)
    if problem is None:
        return {"ok": True, "added": added, "presets": {g: presets_of(after[g]) for g in wants}}
    libs.updateToolLibrary(url, original)
    back = same(tools_of(libs.toolLibraryAtURL(url)), before)
    return {"ok": False, "reason": "After saving, %s." % problem, "putBack": back}


def write_job(adsk, job):
    """One library per run: an error in Fusion can stop a script even when it's caught."""
    libs = adsk.cam.CAMManager.get().libraryManager.toolLibraries
    try:
        return write_library(libs, adsk.core.URL.create(job["url"]), job)
    except Refused as e:
        return {"ok": False, "reason": str(e), "putBack": True}
