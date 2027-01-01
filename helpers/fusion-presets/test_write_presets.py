"""The preset writer against a stand-in for Fusion: `npm run test:presets`."""

import copy
import json
import os
import sys
import types
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import write_presets as w  # noqa: E402


class Parameter:
    def __init__(self, preset, name):
        self.__dict__.update(preset=preset, name=name)

    def __setattr__(self, key, value):
        self.preset[self.name] = value


class Preset:
    def __init__(self, data):
        self.__dict__["data"] = data
        self.__dict__["parameters"] = types.SimpleNamespace(itemByName=lambda n: None if n == "missing" else Parameter(data, n))

    id = property(lambda self: self.data["guid"])

    def __setattr__(self, key, value):
        self.data[key] = value


class Presets:
    def __init__(self, data):
        self.data = data

    count = property(lambda self: len(self.data))

    def item(self, i):
        return Preset(self.data[i])

    def add(self):
        self.data.append({"guid": "new%d" % len(self.data), "name": ""})
        return Preset(self.data[-1])

    def remove(self, i):
        del self.data[i]
        return True


class Tool:
    def __init__(self, data):
        self.data = data
        self.presets = Presets(data["start-values"]["presets"])

    def toJson(self):
        return json.dumps(self.data)


class Library:
    def __init__(self, tools):
        self.tools = tools

    count = property(lambda self: len(self.tools))

    def item(self, i):
        return Tool(self.tools[i])


class Libraries:
    def __init__(self, tools, spoil=None):
        self.saved, self.spoil, self.saves = tools, spoil, 0

    def toolLibraryAtURL(self, url):
        return Library(copy.deepcopy(self.saved)) if url == "lib" else None

    def updateToolLibrary(self, url, lib):
        self.saves += 1
        self.saved = copy.deepcopy(lib.tools)
        if self.spoil and self.saves == 1:
            self.spoil(self.saved)
        return True


def tool(guid):
    return {"guid": guid, "description": guid, "holder": {"gaugeLength": 4.0}, "start-values": {"presets": [{"guid": "a", "name": "NF", "n": 1000, "expressions": {"x": "1"}}, {"guid": "b", "name": "F", "n": 500}]}}


def run(spoil=None, **want):
    tools = [tool("t1"), tool("t2")]
    libs = Libraries(tools, spoil)
    adsk = types.SimpleNamespace(
        cam=types.SimpleNamespace(CAMManager=types.SimpleNamespace(get=lambda: types.SimpleNamespace(libraryManager=types.SimpleNamespace(toolLibraries=libs)))),
        core=types.SimpleNamespace(URL=types.SimpleNamespace(create=lambda u: u)),
    )
    job = {"guid": "t1", "expect": tool("t1")["start-values"]["presets"], "change": [], "add": [], "remove": [], **want}
    return w.write_job(adsk, {"url": "lib", "tools": [job]}), libs, tools


class WritePresets(unittest.TestCase):
    def test_changes_adds_and_removes(self):
        result, libs, _ = run(
            change=[{"guid": "a", "name": "NF Roughing", "values": [["n", 900]]}],
            add=[{"line": "line1", "name": "SS", "values": [["n", 300]]}],
            remove=["b"],
        )
        self.assertTrue(result["ok"], result)
        self.assertEqual([(p["name"], p["n"]) for p in libs.saved[0]["start-values"]["presets"]], [("NF Roughing", 900), ("SS", 300)])
        self.assertEqual(result["added"], {"line1": "new2"})
        self.assertEqual(libs.saved[1], tool("t2"))

    def refuses(self, reason, **want):
        result, libs, tools = run(**want)
        self.assertEqual((result["ok"], result["putBack"]), (False, True))
        self.assertIn(reason, result["reason"])
        self.assertEqual((libs.saves, libs.saved), (0, tools))

    def test_refuses_before_saving(self):
        self.refuses("changed since", expect=[{"guid": "a", "name": "NF", "n": 1}])
        self.refuses("at least one", remove=["a", "b"])
        self.refuses("isn't there any more", change=[{"guid": "zz", "name": "", "values": []}])
        self.refuses("has no missing", change=[{"guid": "a", "name": "", "values": [["missing", 1]]}])
        self.refuses("tool isn't there", guid="gone")

    def puts_back(self, spoil):
        result, libs, tools = run(spoil=spoil, change=[{"guid": "a", "name": "NF", "values": [["n", 900]]}])
        self.assertEqual((result["ok"], result["putBack"], libs.saves), (False, True, 2), result)
        self.assertEqual(libs.saved, tools)

    def test_puts_the_library_back_when_anything_else_moved(self):
        self.puts_back(lambda t: t.pop())
        self.puts_back(lambda t: t[1].update(description="other"))
        self.puts_back(lambda t: t[0]["holder"].update(gaugeLength=6.687))
        self.puts_back(lambda t: t[0]["start-values"]["presets"][1].update(n=501))
        self.puts_back(lambda t: t[0]["start-values"]["presets"].pop())
        self.puts_back(lambda t: t[1].update(guid="t3"))

    def test_allows_rounding_and_a_neighbour_losing_how_it_was_typed(self):
        def spoil(t):
            t[0]["holder"]["gaugeLength"] = 4.0000001
            t[1]["start-values"]["presets"][0]["n"] = 1000.0000001
            t[0]["start-values"]["presets"][1]["expressions"] = {}

        result, _, _ = run(spoil=spoil, change=[{"guid": "a", "name": "NF", "values": [["n", 900]]}])
        self.assertTrue(result["ok"], result)


if __name__ == "__main__":
    unittest.main()
