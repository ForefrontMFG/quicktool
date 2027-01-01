"""The add-in's own logic, with a stand-in for Fusion. Run: npm run test:addin"""

import copy
import itertools
import json
import math
import os
import re
import sys
import tempfile
import types
import unittest
from unittest import mock

# A stand-in for adsk: only what the modules touch when they're imported or used here.
adsk = types.ModuleType('adsk')
core = types.ModuleType('adsk.core')
cam_mod = types.ModuleType('adsk.cam')
for name in ('HTMLEventHandler', 'UserInterfaceGeneralEventHandler', 'CommandCreatedEventHandler', 'CustomEventHandler',
             'WorkspaceEventHandler', 'DocumentEventHandler', 'ApplicationEventHandler'):
    setattr(core, name, type(name, (), {}))
core.PaletteDockingOptions = types.SimpleNamespace(PaletteDockOptionsToVerticalOnly=1)
core.PaletteDockingStates = types.SimpleNamespace(PaletteDockStateRight=4, PaletteDockStateFloating=0)
core.Application = types.SimpleNamespace(get=lambda: APP)
cam_mod.CAM = types.SimpleNamespace(cast=lambda p: p if isinstance(p, FakeCam) else None)
core.Point3D = types.SimpleNamespace(create=lambda *xyz: types.SimpleNamespace(asArray=lambda: xyz))
fusion = types.ModuleType('adsk.fusion')
fusion.PointContainment = types.SimpleNamespace(PointInsidePointContainment=0)
fusion.BRepBody = types.SimpleNamespace(cast=lambda m: m if isinstance(m, FakeBody) else None)
fusion.Occurrence = types.SimpleNamespace(cast=lambda m: m if hasattr(m, 'childOccurrences') else None)
fusion.Component = types.SimpleNamespace(cast=lambda m: None)
adsk.core, adsk.cam, adsk.fusion = core, cam_mod, fusion
sys.modules.update({'adsk': adsk, 'adsk.core': core, 'adsk.cam': cam_mod, 'adsk.fusion': fusion})
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'QuickTool'))

from qt import doc_depths, doc_read, doc_walls, doc_write, panel, quick_check  # noqa: E402

APP = None


class FakePalette:
    """A docked palette keeps to its maximum, less the room above it, and ignores a height."""
    ABOVE = 170

    def __init__(self, width=400, full=904, state=4):
        self.width, self.full, self.dockingState = width, full, state
        self.limit, self.floating = 10_000, 700
        self.setMinimumSize = mock.Mock()

    def setMaximumSize(self, width, height):
        self.limit = height

    @property
    def height(self):
        return min(self.full, self.limit - self.ABOVE) if self.dockingState else self.floating

    @height.setter
    def height(self, value):
        if not self.dockingState:
            self.floating = value


class Items(list):
    """A Fusion collection."""
    count = property(len)

    def item(self, i):
        return self[i]


class Param:
    def __init__(self, value, expression='tool_number'):
        self.value = types.SimpleNamespace(value=value)
        self.expression = expression


class FakeTool:
    def __init__(self, guid, number, setups=('Op 1',), typed_h=None):
        self.guid, self.setups = guid, setups
        self.params = {
            'tool_number': Param(number, str(number)),
            'tool_description': Param('tool ' + guid),
            'tool_lengthOffset': Param(number, typed_h or 'tool_number'),
            'tool_diameterOffset': Param(number),
            'tool_compensationOffset': Param(number),
        }

    @property
    def parameters(self):
        return types.SimpleNamespace(itemByName=self.params.get)

    def toJson(self):
        return json.dumps({'guid': self.guid, 'number': self.params['tool_number'].value.value})


class FakeLibrary(Items):
    accept = True  # or a function of the tool and its new number; 'raise' raises

    def item(self, i):
        """A copy, as Fusion gives: only update() changes the library."""
        t = copy.deepcopy(self[i])
        t.index = i
        return t

    def update(self, tool, _):
        p = tool.params['tool_number']
        ok = self.accept(tool, int(p.expression)) if callable(self.accept) else self.accept
        if ok == 'raise':
            raise RuntimeError('busy')
        if ok:
            p.value.value = int(p.expression)
            self[tool.index].params = tool.params
        return ok

    def operationsByTool(self, tool):
        return [types.SimpleNamespace(parentSetup=types.SimpleNamespace(name=s)) for s in tool.setups]


class FakeCam:
    def __init__(self, tools, setups=('Op 1', 'Op 2'), folders=()):
        self.documentToolLibrary = FakeLibrary(tools)
        self.setups = Items(types.SimpleNamespace(
            name=s, allOperations=Items([types.SimpleNamespace(tool=t) for t in tools if s in t.setups] + [types.SimpleNamespace()])) for s in setups)
        self.ncPrograms = Items(types.SimpleNamespace(
            parameters=types.SimpleNamespace(itemByName=lambda _, f=f: Param(f))) for f in folders)


def open_document(name='Job', products=(), active_command='SelectCommand', commands=None, doc_id='urn:1'):
    global APP
    doc = types.SimpleNamespace(name=name, isModified=False, products=Items(products),
                                dataFile=types.SimpleNamespace(id=doc_id) if doc_id else None) if name else None
    defs = commands or {}
    APP = types.SimpleNamespace(
        activeDocument=doc, log=lambda t: None, fireCustomEvent=mock.Mock(),
        userInterface=types.SimpleNamespace(activeCommand=active_command, commandDefinitions=types.SimpleNamespace(itemById=defs.get)))


def ask(action, **data):
    return json.loads(panel.answer(action, json.dumps(data)))


class Reading(unittest.TestCase):
    def test_says_so_without_a_document_or_manufacture_data(self):
        open_document(name=None)
        self.assertIn('no Manufacture', ask('setups')['error'])
        open_document(products=['a design'])
        self.assertIn('no Manufacture', ask('setups')['error'])

    def test_lists_each_setup_name_once(self):
        open_document(products=['a design', FakeCam([], setups=('Op 1', 'Op 2', 'Op 1'))])
        self.assertEqual(ask('setups'), {'ok': True, 'data': {'documentName': 'Job', 'documentId': 'urn:1', 'setups': ['Op 1', 'Op 2']}})

    def test_an_unsaved_document_has_no_id(self):
        open_document(products=[FakeCam([])], doc_id=None)
        self.assertIsNone(ask('setups')['data']['documentId'])

    def test_check_reads_only_the_wanted_setups(self):
        both, second = FakeTool('a', 5, ('Op 1', 'Op 2')), FakeTool('b', 6, ('Op 2',))
        open_document(products=[FakeCam([both, second], folders=('H:/Job', 'H:/Job'))])
        one = ask('check', setups=['Op 1'])['data']
        self.assertEqual([t['tool']['guid'] for t in one['tools']], ['a'])
        every = ask('check', setups=[])['data']['tools']
        self.assertEqual([(t['tool']['guid'], t['setups'], t['operations']) for t in every], [('a', ['Op 1', 'Op 2'], 2), ('b', ['Op 2'], 1)])

    def test_check_refuses_a_setup_that_is_gone(self):
        open_document(products=[FakeCam([])])
        self.assertIn('no setup "Op 9"', ask('check', setups=['Op 1', 'Op 9'])['error'])


class FakeOperation:
    def __init__(self, name, kind='drill', valid=True, suppressed=False):
        self.name, self.hasToolpath, self.isToolpathValid, self.isSuppressed = name, valid, valid, suppressed
        self.tool = types.SimpleNamespace(toJson=lambda: json.dumps({'type': kind}))


class Depths(unittest.TestCase):
    def read(self, setups, post, wanted=()):
        cam = FakeCam([], setups=())
        cam.setups = Items(types.SimpleNamespace(name=n, allOperations=Items(ops)) for n, ops in setups.items())
        open_document(products=[cam])
        with mock.patch.object(doc_depths, '_post', side_effect=post):
            return ask('depths', setups=list(wanted))['data']

    @staticmethod
    def post_all(_, ops):
        return [{'operation': op.name, 'depthMm': 5} for op in ops]

    def test_reads_only_the_tools_it_knows_in_the_wanted_setups(self):
        ops = [FakeOperation('a'), FakeOperation('b', 'spot drill'), FakeOperation('c', 'reamer'), FakeOperation('d', suppressed=True), types.SimpleNamespace(name='no tool')]
        got = self.read({'Op 1': ops, 'Op 2': [FakeOperation('e')]}, self.post_all, ['Op 1'])
        self.assertEqual([(o['setup'], o['operation']) for o in got['operations']], [('Op 1', 'a'), ('Op 1', 'b')])
        self.assertEqual(got['unread'], [])

    def test_a_tap_comes_with_its_hole_and_shank(self):
        op = FakeOperation('t', 'tap right hand')
        op.tool = types.SimpleNamespace(toJson=lambda: json.dumps({
            'type': 'tap right hand', 'unit': 'inches', 'geometry': {'DC': 0.25, 'LCF': 0.5, 'shoulder-length': 0.75, 'SFDM': 0.2, 'TP': 0.05},
            'shaft': {'segments': [{'height': 0.5, 'lower-diameter': 0.2, 'upper-diameter': 0.2}, {'height': 1, 'lower-diameter': 0.255, 'upper-diameter': 0.255}]}}))
        got = self.read({'Op 1': [op, FakeOperation('a')]}, self.post_all)['operations']
        self.assertAlmostEqual(got[0]['holeMm'], 5.08)
        self.assertEqual([(o['operation'], o['depthMm']) for o in got], [('t', 5), ('a', 5)])
        rounded = [[round(up, 2), round(d, 2)] for up, d in got[0]['above']]
        self.assertEqual(rounded, [[19.05, 5.08], [31.75, 5.08], [31.75, 6.48], [57.15, 6.48], [57.15, 5.08]])
        self.assertNotIn('above', got[1])

    def test_a_form_taps_hole_is_bigger_and_a_tapered_shank_is_followed(self):
        tool = {'type': 'tap right hand', 'unit': 'millimeters', 'description': '3/8-16 GH5 Form Tap', 'geometry': {'DC': 9.525, 'LCF': 19, 'SFDM': 9.525, 'TP': 1.5875},
                'shaft': {'segments': [{'height': 10, 'lower-diameter': 5, 'upper-diameter': 7}]}}
        self.assertAlmostEqual(doc_walls.tap(tool)['holeMm'], 8.731, 3)
        self.assertEqual(len(doc_walls.tap(tool)['above']), 12)
        self.assertAlmostEqual(doc_walls.tap({**tool, 'description': 'Performance tap'})['holeMm'], 7.9375)
        self.assertIsNone(doc_walls.tap({**tool, 'geometry': {'DC': 9.525}})['holeMm'])

    def test_names_what_it_couldnt_read(self):
        ops = [FakeOperation('old', valid=False), FakeOperation('a'), FakeOperation('a')]
        calls = []

        def post(cam, ready):  # the first 'a' posts twice, the second nothing
            calls.append(len(ready))
            return self.post_all(cam, ready * 2) if len(calls) == 1 else []
        got = self.read({'Op 1': ops}, post)
        self.assertEqual(calls, [1, 1])
        self.assertEqual([(u['operation'], u['why']) for u in got['unread']], [('old', 'toolpath'), ('a', 'failed')])

    def test_looks_at_operations_in_the_order_they_run_also_with_a_name_twice(self):
        ops = [FakeOperation(name) for name in ('Chamfer', 'Chamfer', 'Chamfer low')]
        for i, op in enumerate(ops):
            op.tool = types.SimpleNamespace(toJson=lambda i=i: json.dumps({**Walls.T75, 'geometry': {**Walls.T75['geometry'], 'DC': 6 + i}}))
        seen = []

        def look(row, tool, setup, deadline, before):
            seen.append((row['operation'], tool['diameterMm'], len(before)))
            before.append(row)
            return row
        with mock.patch.object(doc_walls, 'read', side_effect=look):
            self.read({'Op 1': ops}, self.post_all)
        self.assertEqual(seen, [('Chamfer', 6, 0), ('Chamfer', 7, 1), ('Chamfer low', 8, 2)])

    def test_refuses_a_setup_that_is_gone(self):
        open_document(products=[FakeCam([])])
        self.assertIn('no setup "Op 9"', ask('depths', setups=['Op 1', 'Op 9'])['error'])

    def test_waits_for_a_complete_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'depths.txt')
            self.assertEqual(doc_depths._lines(path), [])
            for text, lines in (('{"a":1}\nEN', ['{"a":1}']), ('{"a":1}\nEND\n', ['{"a":1}', 'END'])):
                with open(path, 'w') as f:
                    f.write(text)
                self.assertEqual(doc_depths._lines(path), lines)

    def test_one_setup_failing_doesnt_lose_the_others(self):
        def post(cam, ready):
            if ready[0].name == 'a':
                raise RuntimeError('post failed')
            return self.post_all(cam, ready)
        got = self.read({'Op 1': [FakeOperation('a')], 'Op 2': [FakeOperation('b')]}, post)
        self.assertEqual(([o['operation'] for o in got['operations']], [u['operation'] for u in got['unread']]), (['b'], ['a']))


class FakeBody:
    """Boxes, in the model's cm."""

    def __init__(self, *boxes):
        self.boxes = boxes
        corner = lambda pick, side: types.SimpleNamespace(asArray=lambda: [pick(b[side][i] for b in boxes) for i in range(3)])
        self.boundingBox = types.SimpleNamespace(minPoint=corner(min, 0), maxPoint=corner(max, 1))

    def pointContainment(self, p):
        return 0 if any(all(lo < v < hi for lo, v, hi in zip(b[0], p.asArray(), b[1])) for b in self.boxes) else 2


def mill_json(**geometry):
    return {'type': 'flat end mill', 'unit': 'millimeters', 'geometry': {'DC': 10, 'LCF': 20, 'shoulder-length': 20, 'SFDM': 10, **geometry}}


class Walls(unittest.TestCase):
    """A 50 mm high wall at x = 0, the setup's zero 30 mm up from the model's."""

    FLAT = {'x': [1, 0, 0], 'y': [0, 1, 0], 'z': [0, 0, 1], 'origin': [0, 0, 0]}

    def read(self, tool=None, z=0, x=5, shift=30, plane=None, places=None, body=None, seconds=5, before=None, **row):
        body = body or FakeBody(((-2, -5, 0), (0, 5, 8)))
        setup = types.SimpleNamespace(models=Items([types.SimpleNamespace(bRepBodies=Items([body]), childOccurrences=Items())]),
                                      workCoordinateSystem=types.SimpleNamespace(asArray=lambda: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, shift, 0, 0, 0, 1]))
        row = {'operation': 'a', 'kind': 'other', 'tilts': False, 'partTopMm': 50, 'plane': plane or self.FLAT,
               'cuts': places or [[x, y, z, None] for y in (-20, 0, 20)], **row}
        tool = tool or mill_json()
        return doc_walls.read(row, doc_walls.end_mill(tool) or doc_walls.necked(tool), setup, doc_walls.time.monotonic() + seconds, before)

    def test_finds_the_wall_beside_the_tool_and_how_high_it_is(self):
        got = self.read()
        self.assertAlmostEqual(got['wallMm'], 50, delta=0.3)
        self.assertEqual((got['kind'], got['shankMm'], got['shankDiameterMm'], got.get('lowestMm')), ('mill', 20, 10, None))
        self.assertNotIn('cuts', got)
        # Only 15 mm of the wall is above this one, and this one is 1 mm away from it.
        for other in (self.read(z=35), self.read(x=6)):
            self.assertEqual((other['wallMm'], other['shankMm']), (0, 0))
        self.assertGreater(self.read(x=6, stockToLeaveMm=1)['wallMm'], 0)

    def test_finds_a_flat_wall_between_two_of_its_directions(self):
        c, s = doc_walls.math.cos(doc_walls.math.pi / 24), doc_walls.math.sin(doc_walls.math.pi / 24)
        turned = {'x': [c, s, 0], 'y': [-s, c, 0], 'z': [0, 0, 1], 'origin': [5, 0, 0]}
        self.assertGreater(self.read(plane=turned, places=[[0, 0, 0, None]])['wallMm'], 0)

    def test_a_reach_tool_clears_the_wall_up_to_where_its_neck_ends(self):
        neck = lambda height: {**mill_json(SFDM=9), 'shaft': {'segments': [{'height': height, 'lower-diameter': 9, 'upper-diameter': 9}, {'height': 10, 'lower-diameter': 10, 'upper-diameter': 10}]}}
        self.assertEqual(self.read(neck(40))['shankMm'], 0)
        self.assertEqual((self.read(neck(15))['shankMm'], self.read(neck(15))['shankDiameterMm']), (35, 10))
        self.assertEqual(self.read(mill_json(**{'shoulder-length': 45}))['shankMm'], 45)
        # A taper hits where the wall ends, 50 up: not only at its thickest.
        taper = {**mill_json(SFDM=20), 'shaft': {'segments': [{'height': 60, 'lower-diameter': 10, 'upper-diameter': 20}]}}
        self.assertGreater(self.read(taper)['shankDiameterMm'], 10.05)

    def test_a_thicker_shank_hits_a_wall_the_flutes_dont_touch(self):
        got = self.read(mill_json(SFDM=16), x=7)
        self.assertEqual((got['wallMm'], got['shankMm'], got['shankDiameterMm']), (0, 20, 16))
        # A shank only a little thicker, with more stock left than that.
        self.assertEqual(self.read(mill_json(SFDM=10.3), x=5.5, stockToLeaveMm=0.5)['shankDiameterMm'], 10.3)

    def test_a_pass_is_the_most_of_the_wall_cut_at_once(self):
        once = lambda *above, **row: self.read(places=[[5, y, 0, up] for y, up in enumerate(above)], **row)['passMm']
        self.assertAlmostEqual(once(None), 50, delta=0.3)
        self.assertEqual(once(10, 25, 10), 25)
        self.assertEqual(once(None, topMm=25), 25)  # only the bottom of the wall
        # The height is from the place beside the wall, not from the bottom of a pocket further on.
        self.assertAlmostEqual(self.read(places=[[5, 0, 10, None], [40, 0, -10, None]])['wallMm'], 40, delta=0.3)

    def test_says_why_it_couldnt_look(self):
        cases = {'tilts': {'tilts': True}, 'control': {'compensation': 'control'}, 'part': {'shift': 3}, 'slow': {'seconds': -1}}
        self.assertEqual({k: self.read(**v)['why'] for k, v in cases.items()}, {k: k for k in cases})
        self.assertEqual(doc_walls.read({'operation': 'a', 'tilts': False}, doc_walls.end_mill(mill_json()), None, 0)['why'], 'no cuts')
        self.assertEqual(self.read(partTopMm=None)['why'], 'part')

    def test_knows_an_end_mill(self):
        self.assertEqual(doc_walls.end_mill({**mill_json(DC=0.5, LCF=1), 'unit': 'inches'})['fluteMm'], 25.4)
        chamfer = lambda flute, tip: doc_walls.end_mill({**mill_json(DC=6.35, LCF=flute, TA=45, **{'tip-diameter': tip}), 'type': 'chamfer mill'})
        self.assertIsNone(chamfer(2.67, 1))  # T75
        self.assertIsNotNone(chamfer(7, 5.8))  # an end mill with a corner chamfer
        self.assertIsNone(doc_walls.end_mill({**mill_json(DC=12.7, LCF=4.76, TA=45, **{'tip-diameter': 7.94}), 'type': 'chamfer mill'}))  # T157
        self.assertIsNone(doc_walls.end_mill({**mill_json(), 'type': 'thread mill'}))

    # As they're in the library.
    T75 = {**mill_json(DC=6.35, LCF=2.667, SFDM=6.35, TA=45, **{'shoulder-length': 2.667, 'tip-diameter': 1.016}), 'type': 'chamfer mill'}
    T86 = {**mill_json(DC=6.35, LCF=1.448, SFDM=6.35, TA=60, **{'shoulder-length': 6.35, 'tip-diameter': 1.524}), 'type': 'chamfer mill'}
    T157 = {**mill_json(DC=12.7, LCF=4.7625, SFDM=7.9375, TA=45, **{'shoulder-length': 30.1625, 'tip-diameter': 7.9375}), 'type': 'chamfer mill',
            'shaft': {'segments': [{'height': 10, 'lower-diameter': 12.7, 'upper-diameter': 12.7}]}}
    T90 = {**mill_json(DC=6.096, LCF=1.4224, SFDM=6.35, **{'shoulder-length': 15.875}), 'type': 'thread mill'}
    T163 = {**mill_json(DC=9.398, LCF=25.4, SFDM=9.53, **{'shoulder-length': 25.4}), 'type': 'thread mill'}
    T27 = {**mill_json(DC=3.175, LCF=2.7178, SFDM=2.286, **{'shoulder-length': 2.7178}), 'type': 'lollipop mill',
           'shaft': {'segments': [{'height': 12.7, 'lower-diameter': 2.286, 'upper-diameter': 2.286}, {'height': 19.05, 'lower-diameter': 3.175, 'upper-diameter': 3.175}]}}

    def hit(self, *args, **row):
        got = self.read(*args, **row)
        self.assertNotIn('why', got)
        return got['hitMm'], got['hitDiameterMm'], got['pastEdge']

    def test_knows_a_necked_tool(self):
        self.assertIsNone(doc_walls.necked(mill_json()))
        self.assertIsNone(doc_walls.necked({**mill_json(DC=6, LCF=7, TA=45, **{'tip-diameter': 5.8}), 'type': 'chamfer mill'}))  # T82, an end mill
        starts = lambda tool: [round(b[0], 2) for b in doc_walls.necked(tool)['body']]
        self.assertEqual([starts(t) for t in (self.T75, self.T86, self.T90, self.T163)], [[2.67], [1.39, 6.35], [15.88], [25.4]])
        self.assertEqual(starts(self.T157), [4.76, 30.16, 40.16])
        # Flutes typed in longer than the angle: the edge ends where the angle does.
        self.assertAlmostEqual(doc_walls.necked({**self.T75, 'geometry': {**self.T75['geometry'], 'LCF': 5}})['edgeMm'], 2.667)

    def test_a_chamfer_mills_body_hits_a_wall_above_the_angle(self):
        # A wall to 50, the tip at 48: the body would only start above it.
        self.assertEqual(self.hit(self.T75, x=1, z=48), (0, 0, False))
        self.assertEqual(self.hit(self.T75, x=3, z=40), (2.67, 6.35, False))
        self.assertEqual(self.hit(self.T75, x=4, z=40), (0, 0, False))
        self.assertAlmostEqual(self.read(self.T75, x=3, z=40)['partMm'], 10, delta=0.3)

    def test_a_chamfer_mills_body_can_run_along_a_wall(self):
        # Bracket, proven: a chamfer at the foot of a wall, with the body flush with it.
        t = {**self.T75, 'geometry': {**self.T75['geometry'], 'DC': 12.7, 'SFDM': 12.7, 'LCF': 5, 'shoulder-length': 5, 'tip-diameter': 2.7}}
        for tool, radius in ((self.T75, 3.175), (t, 6.35)):
            self.assertEqual(self.hit(tool, x=radius, z=40), (0, 0, False))
            self.assertEqual(self.hit(tool, x=radius - 0.1, z=40)[1], radius * 2)

    def test_a_chamfer_higher_than_the_angled_edge(self):
        # Steps of 0.05 stand in for a 45 degree face going back from the tool, 5 mm up to its top at 50.
        face = lambda height: FakeBody(((-2, -5, 0), (0, 5, 8 - height / 10)), *[((-2, -5, 7 - height / 10), (-i * 0.005, 5, 8 - height / 10 + i * 0.005)) for i in range(int(height / 0.05) + 1)])
        # The tip's edge, 0.508 out, is on the bottom of the face.
        self.assertEqual(self.hit(self.T75, x=0.508, z=45, body=face(5)), (0, 0, True))
        self.assertEqual(self.hit(self.T75, x=0.508, z=48, body=face(2)), (0, 0, False))
        steps = lambda up: [[0.508, y, 45, up] for y in (-20, 0, 20)]
        self.assertEqual(self.hit(self.T75, places=steps(2.5), body=face(5)), (0, 0, False))
        self.assertEqual(self.hit(self.T75, places=steps(4), body=face(5)), (0, 0, True))
        # Cut a bit into the part, or with the flute length typed in a little short.
        self.assertEqual(self.hit(self.T75, x=0.308, z=45, body=face(5), stockToLeaveMm=-0.2), (0, 0, True))
        self.assertEqual(self.hit({**self.T75, 'geometry': {**self.T75['geometry'], 'LCF': 2.47, 'shoulder-length': 2.47}}, x=0.508, z=45, body=face(5)), (0, 0, True))
        # T77's flute length is a little shorter than its angle.
        t77 = {**self.T75, 'geometry': {**self.T75['geometry'], 'DC': 9.525, 'LCF': 3.81, 'shoulder-length': 3.81, 'SFDM': 9.525, 'tip-diameter': 1.778}}
        self.assertEqual(self.hit(t77, x=0.889, z=45, body=face(5)), (0, 0, True))

    def test_a_chamfer_cut_in_several_operations(self):
        # 5 mm high, cut by T75 with its 2.667 mm edge: from 45 and, 2.5 mm higher and back, from 47.5.
        face = FakeBody(((-2, -5, 0), (0, 5, 7.5)), *[((-2, -5, 6.5), (-i * 0.005, 5, 7.5 + i * 0.005)) for i in range(101)])
        lower, upper = ([[x, y, z, None] for y in range(-20, 21, 2)] for x, z in ((0.508, 45), (-1.992, 47.5)))
        both = lambda *ops: [self.read(self.T75, places=p, body=face, before=before)['pastEdge'] for before in [[]] for p in ops]
        self.assertEqual(both(upper, lower), [False, False])
        # The lower one first has the tool against what the upper one still has to cut, and alone it leaves it.
        self.assertEqual(both(lower, upper), [True, False])
        self.assertEqual(both(lower), [True])
        # A step the edge can't bridge, one somewhere else, and one from another zero don't help.
        self.assertEqual(both([[p[0], p[1], 48.5, None] for p in upper], lower)[1], True)
        self.assertEqual(both([[p[0], p[1] + 60, 47.5, None] for p in upper], lower)[1], True)
        self.assertEqual(self.read(self.T75, places=lower, body=face, before=[([1] * 12, upper)])['pastEdge'], True)

    def test_a_wall_isnt_a_chamfer_that_goes_on(self):
        """At any angle, at a sharp corner, on a round boss or in a hole, for every size and angle of tool."""
        turn = lambda d, x, y: (x * math.cos(d) - y * math.sin(d), x * math.sin(d) + y * math.cos(d))
        shapes = {  # how far outside the shape a place is, in mm
            'wall': lambda x, y: x, 'corner': lambda x, y: math.hypot(max(x, 0), max(y, 0)) if max(x, y) > 0 else max(x, y),
            'boss': lambda x, y: math.hypot(x + 7, y) - 7, 'hole': lambda x, y: 30 - math.hypot(x - 30, y)}
        for size, angle in ((3, 45), (6.35, 30), (6.35, 45), (6.35, 60), (12.7, 45), (25.4, 30), (25.4, 45)):
            slope, r = math.tan(math.radians(angle)), size / 2
            edge = 0.8 * r / slope
            for (name, outside), degrees, off in itertools.product(shapes.items(), range(0, 91, 3), (0, -0.2, -0.3)):
                d = math.radians(degrees)
                # Where the tool is, `off` into the part; the chamfer's end is at the edge's, or 5 mm higher.
                at = turn(d, r + off, 0) if name != 'corner' else ((r + off) * math.cos(d), (r + off) * math.sin(d))
                # Beside a corner's tip a higher chamfer is out of reach: the sides next to it show it.
                for higher in (0,) if name == 'corner' and degrees else (0, 5):
                    def inside(x, y, z):
                        x, y = (x, y) if name == 'corner' else turn(-d, x, y)
                        return 0 < z < edge + 10 and outside(x, y) < -min(z - edge, higher) * slope
                    side = types.SimpleNamespace(top_z=edge + 10, deadline=math.inf, inside=inside)
                    with self.subTest(name, size=size, angle=angle, degrees=degrees, off=off, higher=higher):
                        self.assertEqual(doc_walls.Side.leans(side, [*at, 0], edge, r, slope), bool(higher))

    def test_a_boss_smaller_than_the_body_is_seen(self):
        boss = FakeBody(((-0.3, -0.3, 0), (0.3, 0.3, 8)))
        t76 = {**mill_json(DC=10, LCF=5, SFDM=10, TA=45, **{'shoulder-length': 5}), 'type': 'chamfer mill'}
        self.assertEqual(self.hit(t76, places=[[0, 0, 42, None]], body=boss), (5, 10, False))
        self.assertAlmostEqual(self.read(t76, places=[[0, 0, 42, None]], body=boss)['partMm'], 8, delta=0.3)
        self.assertEqual(self.hit(t76, places=[[0, 0, 46, None]], body=boss), (0, 0, False))

    def test_a_hit_isnt_lost_when_the_time_runs_out(self):
        real, calls = doc_walls.Side.touches, []

        def touches(side, *args):
            calls.append(1)
            if len(calls) > 1:
                raise doc_walls.Slow
            return real(side, *args)
        with mock.patch.object(doc_walls.Side, 'touches', touches):
            self.assertEqual(self.hit(self.T75, x=3, z=40)[0], 2.67)

    def test_a_double_angle_cutter_reaches_to_the_end_of_its_neck(self):
        self.assertEqual(self.hit(self.T157, x=6.3, z=21), (0, 0, False))
        self.assertEqual(self.hit(self.T157, x=6.3, z=15), (30.16, 12.7, False))
        self.assertEqual(self.hit(self.T157, x=3.9, z=40), (4.76, 7.94, False))  # the neck itself

    def test_a_thread_mill_reaches_to_its_shank(self):
        self.assertEqual(self.hit(self.T90, x=2.5, z=35), (0, 0, False))
        self.assertEqual(self.hit(self.T90, x=2.5, z=30), (15.88, 6.35, False))
        self.assertEqual(self.hit(self.T163, x=4.5, z=20), (25.4, 9.53, False))
        self.assertEqual(self.hit(self.T163, x=4.5, z=25), (0, 0, False))

    def test_a_ledge_over_an_undercut_hits_the_neck(self):
        # The part is open from 40 to 45 and has a 5 mm ledge above.
        ledge = FakeBody(((-2, -5, 0), (0, 5, 7)), ((-2, -5, 7.5), (0, 5, 8)))
        self.assertEqual(self.hit(self.T27, x=1.0, z=40, body=ledge), (2.72, 2.29, False))
        self.assertEqual(self.hit(self.T27, x=1.3, z=40, body=ledge), (0, 0, False))

    def test_an_end_mill_in_a_drilling_cycle_isnt_checked_but_a_chamfer_mill_is(self):
        self.assertEqual(self.read(holes=1)['why'], 'cycle')
        self.assertEqual(self.hit(self.T75, x=3, z=40, holes=1)[0], 2.67)
        self.assertEqual(doc_walls.read({'operation': 'a', 'tilts': False, 'holes': 1, 'cuts': []}, doc_walls.necked(self.T90), None, 0)['why'], 'cycle')

    def test_one_that_fails_is_named_and_the_rest_go_on(self):
        ops = [FakeOperation('bad', 'flat end mill'), FakeOperation('b')]
        cam = FakeCam([], setups=())
        cam.setups = Items([types.SimpleNamespace(name='Op 1', allOperations=Items(ops))])
        open_document(products=[cam])
        with mock.patch.object(doc_depths, '_post', side_effect=Depths.post_all), mock.patch.object(doc_walls, 'read', side_effect=RuntimeError):
            got = ask('depths', setups=[])['data']
        self.assertEqual([(o['operation'], o.get('why')) for o in got['operations']], [('bad', 'failed'), ('b', None)])
        self.assertEqual(got['reads'], ['drills', 'end mills', 'taps', 'necked tools'])


class Writing(unittest.TestCase):
    edit = {'index': 0, 'guid': 'a', 'from': 5, 'to': 9, 'fixOffsets': False}

    def write(self, *edits, name='Job', wanted_id='urn:1', **doc):
        self.tools = [FakeTool('a', 5, typed_h='5'), FakeTool('b', 6)]
        self.cam = FakeCam(self.tools)
        open_document(products=[self.cam], **doc)
        return lambda: ask('apply', documentName=name, documentId=wanted_id, edits=list(edits))

    def numbers(self):
        return [t.params['tool_number'].value.value for t in self.tools]

    def test_writes_only_the_tool_it_was_given(self):
        go = self.write(self.edit)
        self.assertEqual(go()['data'], {'done': [{'index': 0, 'updated': True}]})
        self.assertEqual(self.numbers(), [9, 6])
        self.assertEqual(self.tools[0].params['tool_lengthOffset'].expression, '5')

    def test_sets_typed_over_offsets_back_to_follow_the_number(self):
        self.write({**self.edit, 'fixOffsets': True})()
        self.assertEqual(self.tools[0].params['tool_lengthOffset'].expression, 'tool_number')

    def test_writes_nothing_when_any_tool_moved(self):
        for bad in ({**self.edit, 'index': 1, 'guid': 'x', 'from': 6}, {**self.edit, 'index': 1, 'guid': 'b', 'from': 7}, {**self.edit, 'index': 2}):
            self.assertIn('Nothing written', self.write(self.edit, bad)()['error'])
            self.assertEqual(self.numbers(), [5, 6])

    def test_writes_nothing_in_another_document_or_under_an_open_command(self):
        self.assertIn('isn\'t Other', self.write(self.edit, name='Other')()['error'])
        self.assertIn('Another document', self.write(self.edit, doc_id='urn:2')()['error'])
        self.assertIn('Another document', self.write(self.edit, doc_id=None)()['error'])
        self.assertIn('Finish or cancel', self.write(self.edit, active_command='ToolLibrary')()['error'])
        self.assertEqual(self.numbers(), [5, 6])

    def test_writes_only_whole_numbers_from_2_to_200(self):
        for bad in (1, 0, 201, 9.0, True, '9', '5 + 4', None):
            self.assertIn('Nothing written', self.write(self.edit, {**self.edit, 'index': 1, 'guid': 'b', 'from': 6, 'to': bad})()['error'])
            self.assertEqual(self.numbers(), [5, 6])

    def test_puts_every_number_back_when_fusion_refuses_one(self):
        second = {'index': 1, 'guid': 'b', 'from': 6, 'to': 10, 'fixOffsets': False}
        for refusal in (False, 'raise'):
            go = self.write({**self.edit, 'fixOffsets': True}, second)
            self.cam.documentToolLibrary.accept = lambda t, n: refusal if n == 10 else True
            self.assertIn('put back', go()['error'])
            self.assertEqual(self.numbers(), [5, 6])
            self.assertEqual(self.tools[0].params['tool_lengthOffset'].expression, '5')

    def test_says_what_was_written_when_it_cant_be_put_back(self):
        second = {'index': 1, 'guid': 'b', 'from': 6, 'to': 10, 'fixOffsets': False}
        go = self.write(self.edit, second)
        self.cam.documentToolLibrary.accept = lambda t, n: n == 9
        self.assertEqual(go()['data'], {'done': [{'index': 0, 'updated': True}, {'index': 1, 'updated': False}]})


class Doors(unittest.TestCase):
    """What the page can make the add-in do."""

    def test_starts_only_listed_fixture_commands(self):
        ran = []
        command = types.SimpleNamespace(execute=lambda: ran.append(1))
        open_document(commands={'QuickStack_Orient': command, 'QuickStack_Post': command})
        self.assertEqual(ask('fixtureCommands')['data'], {'available': ['QuickStack_Orient']})
        self.assertTrue(ask('runFixtureCommand', id='QuickStack_Orient')['ok'])
        self.assertFalse(ask('runFixtureCommand', id='QuickStack_Post')['ok'])
        self.assertIn('isn\'t running', ask('runFixtureCommand', id='QuickStack_SoftJaws')['error'])
        self.assertEqual(ran, [1])

    def test_every_button_on_the_page_is_allowed(self):
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        with open(os.path.join(root, 'src', 'components', 'panel', 'fixtures-tab.tsx'), encoding='utf-8') as f:
            on_page = re.findall(r'id: "(\w+)"', f.read())
        self.assertEqual(on_page, panel.FIXTURE_COMMANDS)

    def test_opens_only_the_apps_own_pages(self):
        open_document()
        with mock.patch.object(panel.webbrowser, 'open') as opened:
            for path in ('/rtas', '/changeovers/abc', '/rtas?q=1'):
                self.assertTrue(ask('openPage', path=path)['ok'], path)
            self.assertEqual(opened.call_args_list[0].args, ('http://localhost:3100/rtas',))
            opened.reset_mock()
            for path in ('@evil.example', '//evil.example', '/rtas/../api', '/rtasx', 'https://evil.example', '', None, 5):
                self.assertFalse(ask('openPage', path=path)['ok'], path)
            opened.assert_not_called()

    def test_answers_unknown_and_broken_requests(self):
        open_document()
        self.assertIn('doesn\'t know', ask('format')['error'])
        self.assertFalse(json.loads(panel.answer('apply', '{}'))['ok'])
        self.assertFalse(json.loads(panel.answer('setups', 'not json'))['ok'])


class StayingOpen(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        patch = mock.patch.object(panel, 'SETTINGS_PATH', os.path.join(self.dir.name, 's.json'))
        patch.start()
        self.addCleanup(patch.stop)
        show = mock.patch.object(panel, 'show')
        self.show = show.start()
        self.addCleanup(show.stop)
        push = mock.patch.object(panel, 'push')
        push.start()
        self.addCleanup(push.stop)
        panel._closed_at = None

    def test_quitting_fusion_doesnt_count_as_closing_it(self):
        with mock.patch.object(panel, '_clean_up'):
            panel._on_closed(None)
            panel.stop()
            self.assertTrue(panel.is_wanted())
            panel._on_closed(None)
            panel._closed_at -= panel.QUIT_SECONDS + 1
            panel.stop()
            self.assertFalse(panel.is_wanted())

    def test_folds_to_the_buttons_and_back_to_the_same_width(self):
        palette = FakePalette(width=520)
        open_document()
        APP.userInterface.palettes = types.SimpleNamespace(itemById=lambda _: palette)
        with mock.patch.object(panel, 'app_is_up', return_value=True) as up:
            self.assertTrue(ask('fold', folded=True)['ok'])
            self.assertEqual((palette.width, panel.is_folded()), (panel.FOLDED_WIDTH, True))
            panel.set_wanted(False)  # closing it keeps the rest
            self.assertTrue(panel.is_folded())
            up.return_value = False  # the "app isn't running" page gets its room
            panel.fit(palette)
            self.assertEqual(palette.width, 520)
            up.return_value = True
            panel.fit(palette)
            self.assertEqual(palette.width, panel.FOLDED_WIDTH)
            ask('fold', folded=False)
            self.assertEqual((palette.width, panel.is_folded()), (520, False))
            palette.width = 610  # dragged wider: left alone
            panel.fit(palette)
            self.assertEqual(palette.width, 610)

    def test_the_docked_height_leaves_the_bottom_of_the_view_free(self):
        palette = FakePalette()
        open_document()
        APP.userInterface.palettes = types.SimpleNamespace(itemById=lambda _: palette)
        for above in (170, 120, 200):  # what Fusion keeps above the panel can change
            palette.ABOVE = above
            panel.fit(palette)
            self.assertEqual(palette.height, 904 - panel.GAP)
        self.assertEqual(ask('height')['data'], {'height': 856})

        ask('height', height=700)
        self.assertEqual((palette.height, panel.gap()), (700, panel.GAP))  # still dragging: nothing saved
        ask('height', height=600.4, save=True)
        self.assertEqual((palette.height, panel.gap()), (600, 304))
        palette.full = 1100  # a taller window keeps the same room free
        panel.fit(palette)
        self.assertEqual(palette.height, 796)

        ask('height', height=5000, save=True)
        self.assertEqual((palette.height, panel.gap()), (1100, 0))
        ask('height', height=10, save=True)
        self.assertEqual(palette.height, panel.MIN_HEIGHT)
        ask('height', reset=True)
        self.assertEqual((palette.height, panel.gap()), (1100 - panel.GAP, panel.GAP))

    def test_fits_again_once_the_new_workspace_is_laid_out(self):
        palette = FakePalette(full=954)  # Manufacture has no timeline, so its view is taller
        palette.isVisible = True
        open_document()
        APP.userInterface.palettes = types.SimpleNamespace(itemById=lambda _: palette)
        panel.fit(palette)
        panel._on_workspace(None)
        APP.fireCustomEvent.assert_called_once_with(panel.FIT_EVENT_ID, '')
        palette.full = 904  # Design, a moment later
        panel._on_fit(None)
        self.assertEqual(palette.height, 904 - panel.GAP)

    def test_a_floating_panel_isnt_held_to_the_docked_height(self):
        palette = FakePalette()
        open_document()
        APP.userInterface.palettes = types.SimpleNamespace(itemById=lambda _: palette)
        panel.fit(palette)
        palette.dockingState = 0
        panel.fit(palette)
        self.assertEqual(palette.limit, panel.NO_LIMIT)
        ask('height', height=500, save=True)
        self.assertEqual((palette.height, panel.gap()), (500, panel.GAP))

    def test_comes_back_after_a_workspace_switch(self):
        panel._on_leaving_workspace(None)
        panel._on_closed(None)  # Fusion clearing the palette
        panel._on_workspace(None)
        self.show.assert_called_once()

    def test_stays_closed_once_the_person_closes_it(self):
        panel._on_closed(None)
        panel._on_leaving_workspace(None)
        panel._on_workspace(None)
        self.show.assert_not_called()


class QuickCheck(unittest.TestCase):
    SETTINGS = dict(quick_check.DEFAULTS, pockets=3)

    def machine(self, *tools):
        return [dict(number=n, pocket=p, lengthMm=length, diameterMm=0.0) for n, p, length in tools]

    def need(self, n, length=100.0, name='Tool', setups=('Op 1',), dia=10.0):
        return dict(number=n, name=name, setups=list(setups), lengthMm=length, diameterMm=dia)

    def check(self, machine, required, **settings):
        return quick_check.compare(self.machine(*machine), required, dict(self.SETTINGS, **settings))

    def test_ready_when_everything_is_in(self):
        r = self.check([(1, 1, 120.0), (5, 'SPINDLE', 100.5), (40, 2, 250.0)], [self.need(1), self.need(5), self.need(40)])
        self.assertTrue(r['ready'])
        self.assertEqual((r['load'], r['swap'], r['doneWith'], r['makeRoom']), ([], [], [], []))

    def test_a_job_number_has_to_fit_by_length_and_a_permanent_one_doesnt(self):
        r = self.check([(5, 1, 130.0), (40, 2, 250.0)], [self.need(5), self.need(40)])
        self.assertEqual([(t['number'], t['machineMm'], t['fusionMm']) for t in r['swap']], [(5, 130.0, 100.0)])
        self.assertFalse(r['ready'])

    def test_a_job_tool_without_a_length_is_a_question_not_a_swap(self):
        self.assertEqual([t['number'] for t in self.check([(5, 1, 0.0)], [self.need(5)])['unsure']], [5])
        self.assertEqual([t['number'] for t in self.check([(5, 1, 100.0)], [self.need(5, None)])['unsure']], [5])

    def test_only_takes_permanent_tools_out_when_there_isnt_room(self):
        full = [(3, 1, 90.0), (40, 2, 90.0), (41, 3, 90.0), (42, 'SPINDLE', 90.0)]
        r = self.check(full, [self.need(50), self.need(40)])
        self.assertEqual((r['doneWith'], r['makeRoom'], r['short']), ([3], [], 0))
        r = self.check(full, [self.need(50), self.need(51), self.need(40)])
        self.assertEqual((r['doneWith'], r['makeRoom'], r['short']), ([3], [42], 0))
        r = self.check(full, [self.need(n) for n in (40, 41, 42, 50, 51)])
        self.assertEqual((r['makeRoom'], r['short']), ([], 1))

    def test_the_probe_is_left_alone_but_takes_a_pocket(self):
        r = self.check([(1, 1, 90.0), (40, 2, 90.0), (41, 3, 90.0), (42, 'SPINDLE', 90.0)], [self.need(50)])
        self.assertEqual(r['makeRoom'], [42])
        self.assertEqual(self.check([], [self.need(1)])['load'], [])

    def test_two_tools_on_one_number(self):
        r = self.check([(5, 1, 100.0)], [self.need(5, 100.0, 'A'), self.need(5, 120.0, 'B'), self.need(6, 80.0, 'C'), self.need(6, 80.5, 'C')])
        self.assertEqual(r['conflicts'], [{'number': 5, 'names': ['A', 'B']}])

    def test_a_tool_without_a_number(self):
        r = self.check([], [self.need(0, name='New')], probe=0)
        self.assertEqual((r['unnumbered'], r['load'], r['ready']), (['New'], [], False))

    def test_lengths_come_from_fusion_in_mm(self):
        tool = {'unit': 'inches', 'description': 'EM', 'post-process': {'number': 7}, 'geometry': {'assemblyGaugeLength': 4, 'DC': 0.5}}
        self.assertEqual(quick_check.required_tools({'tools': [{'tool': tool, 'setups': ['Op 1']}]}),
                         [dict(number=7, name='EM', setups=['Op 1'], lengthMm=101.6, diameterMm=12.7)])

    def haas(self, **over):
        v = dict(toolid='1,2,3', pocket='4,0,-101', lengthgeo='100.5,90,0', actualdiam='0,0,0')
        v.update(over)
        names = dict(toolid='TOOL_ASSET_ID', pocket='Pocket', lengthgeo='LengthGeometry', actualdiam='ActualDiameter')
        return ''.join('<Message dataItemId="{}" sequence="1" name="{}">{}</Message>'.format(k, names[k], x) for k, x in v.items())

    def test_reads_a_haas(self):
        self.assertEqual([(t['number'], t['pocket'], t['lengthMm']) for t in quick_check.parse_haas(self.haas())],
                         [(1, 4, 100.5), (2, 'SPINDLE', 90.0), (3, None, 0.0)])

    def test_refuses_half_a_reading(self):
        for over in (dict(lengthgeo='UNAVAILABLE'), dict(lengthgeo='100,90'), dict(pocket='4,,1')):
            with self.assertRaises(quick_check.CheckError):
                quick_check.parse_haas(self.haas(**over))
        with self.assertRaises(quick_check.CheckError):
            quick_check.parse_haas('<html>')

    def test_reads_a_tool_file(self):
        tools = quick_check.parse_csv('\ufeffTool,Pocket,Length_mm\r\n1,spindle,100\r\n2,,0\r\n')
        self.assertEqual([(t['number'], t['pocket'], t['lengthMm']) for t in tools], [(1, 'SPINDLE', 100.0), (2, None, 0.0)])
        for bad in ('tool,pocket\n1,2', 'tool,pocket,length_mm\n1,2,', ''):
            with self.assertRaises(quick_check.CheckError):
                quick_check.parse_csv(bad)

    def test_says_when_the_machine_cant_be_read(self):
        for host in ('', 'bad host'):
            with self.assertRaises(quick_check.CheckError):
                quick_check.read_machine(dict(self.SETTINGS, host=host))
        with self.assertRaises(quick_check.CheckError):
            quick_check.read_machine(dict(self.SETTINGS, connection='csv', host='/not/there.csv'))

    def test_settings_keep_only_what_fits(self):
        s = quick_check.clean_settings({'connection': 'ftp', 'host': ' 10.0.0.5 ', 'pockets': 0, 'jobLast': 30, 'port': True})
        self.assertEqual(s, dict(quick_check.DEFAULTS, host='10.0.0.5', jobLast=30))
        self.assertEqual(quick_check.clean_settings(None), quick_check.DEFAULTS)

    def test_the_answer_goes_back_through_fusions_own_event(self):
        fired = []
        app = types.SimpleNamespace(fireCustomEvent=lambda event, text: fired.append((event, json.loads(text))))
        with mock.patch.object(panel, '_app', lambda: app):
            with mock.patch.object(quick_check, 'read_machine', lambda s: self.machine((5, 1, 100.0))):
                panel._quick_worker(7, [self.need(5)], self.SETTINGS)
            panel._quick_worker(8, [], dict(self.SETTINGS, host=''))
        self.assertEqual([(e, a['id'], 'result' in a) for e, a in fired], [(panel.QUICK_EVENT_ID, 7, True), (panel.QUICK_EVENT_ID, 8, False)])


if __name__ == '__main__':
    unittest.main()
