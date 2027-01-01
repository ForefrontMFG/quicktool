"""Whether the part has a wall beside a tool, above its cutting edges. Doesn't change the document.

The operation's top height can't tell: it's usually the top of the stock, far above
the wall being cut. So this looks at the finished part, around the places the post
(depths.cps) says the tool cut.
"""

import math
import time

import adsk.core
import adsk.fusion

MM = 25.4
SAME_MM = 0.05
ABOVE = 0.1  # a wall as high as the flutes is fine
# Directions looked in around the tool. A flat wall can be between two of them: GAP is
# how far from the tool's side that puts it, as a part of the radius.
DIRECTIONS = 24
GAP = 1 - math.cos(math.pi / DIRECTIONS)
FINE = 96  # directions to tell a chamfer from a wall
CORNER = 0.06  # mm between them for a second look: a sharp corner between two looks further away than it is
END_MILLS = ('flat end mill', 'bull nose end mill', 'ball end mill')
TAPS = ('tap right hand', 'tap left hand')
# Their shank isn't ground to cut beside a wall: nothing above the edges may touch the part.
NECKED = ('thread mill', 'lollipop mill', 'dovetail mill', 'slot mill')
EVERY = 1  # mm between the heights looked at along a neck, which can pass under a ledge
EVERY_THICK = 5  # and along a piece as thick as the cutter, which had to come down past it
INSIDE = 1.25  # mm between the rings looked at inside a body, for a boss smaller than it
CHAMFER_ABOVE = 0.3  # a chamfer in line with the angled edge is this close to the body above it


def _sizes(tool):
    """Its geometry by name, in mm, and its shaft's pieces as (height, diameter below, diameter above)."""
    g = tool.get('geometry') or {}
    k = MM if tool.get('unit') == 'inches' else 1
    segments = [tuple((s.get(n) or 0) * k for n in ('height', 'lower-diameter', 'upper-diameter'))
                for s in (tool.get('shaft') or {}).get('segments') or []]
    return (lambda name: (g.get(name) or 0) * k), segments


def _cone(tool, size):
    """How high a chamfer mill's angled edge goes."""
    angle = math.radians((tool.get('geometry') or {}).get('TA') or 0)
    return (size('DC') - size('tip-diameter')) / 2 / math.tan(angle) if 0 < angle < math.pi / 2 else math.inf


def _above(up, segments, shank):
    """[height, diameter] where the shaft changes, from `up` to the shank."""
    above = []
    for height, low, high in segments:
        steps = max(1, math.ceil(height)) if abs(high - low) > SAME_MM else 1  # a taper, every mm
        above += [[up + height * i / steps, low + (high - low) * i / steps] for i in range(steps + 1)]
        up += height
    return above + [[up, shank]]


def tap(tool):
    """A tap's hole and where its shank changes, in mm. None when it isn't a tap."""
    if tool.get('type') not in TAPS:
        return None
    size, segments = _sizes(tool)
    # Fusion has no kind for form taps, only the name. Their hole is about half a pitch bigger.
    formed = 'form' in str(tool.get('description') or '').lower().split()
    pitch = size('TP')
    hole = size('DC') - pitch * (0.5 if formed else 1) if pitch else None
    return {'holeMm': hole, 'above': _above(max(size('LCF'), size('shoulder-length')), segments, size('SFDM'))}


def necked(tool):
    """A chamfer mill's, thread mill's or undercutting tool's sizes in mm, or None when it's something else.

    `body` is everything above its cutting edges, as [from, to, diameter there, diameter at the top].
    """
    kind = tool.get('type')
    if kind not in NECKED + ('chamfer mill',) or end_mill(tool):
        return None
    size, segments = _sizes(tool)
    diameter, edge, shank = size('DC'), size('LCF'), size('SFDM') or size('DC')
    slope = None
    if kind == 'chamfer mill' and shank >= diameter - SAME_MM:
        # A double angle cutter's edge (T157) goes back in above its widest point, to a neck.
        edge = min(edge, _cone(tool, size))
        slope = math.tan(math.radians((tool.get('geometry') or {}).get('TA') or 0))
    body, up = [], max(edge, size('shoulder-length'))
    if up > edge:
        if shank < diameter - SAME_MM:
            body.append([edge, up, shank, shank])
        elif kind == 'chamfer mill':
            body.append([edge, up, diameter, diameter])
        # On the others the tool is ground back up to there (T90), and Fusion doesn't say how far.
    for height, low, high in segments:
        body.append([up, up + height, low, high])
        up += height
    body.append([up, math.inf, shank, shank])
    return {'diameterMm': diameter, 'edgeMm': edge, 'slope': slope, 'body': body}


def end_mill(tool):
    """The tool's sizes in mm, or None when it isn't an end mill."""
    size, segments = _sizes(tool)
    kind = tool.get('type')
    if kind == 'chamfer mill':
        # Corner chamfer end mills are entered as chamfer mills too: their flutes go on well
        # above the angle. A double angle cutter's (T157) are twice as high as one angle.
        if size('LCF') <= 2.5 * _cone(tool, size):
            return None
    elif kind not in END_MILLS:
        return None
    diameter, flute = size('DC'), size('LCF')
    up = max(flute, size('shoulder-length'))  # between the two the tool is ground back
    return {'diameterMm': diameter, 'fluteMm': flute, 'above': _above(up, segments, size('SFDM') or diameter)}


class Slow(Exception):
    """The part has too much to look at for the time there is."""


def read(row, tool, setup, deadline, before=None):
    """One milling operation, with what the part has beside the tool. `deadline` is in time.monotonic()'s seconds.

    `tool` is from end_mill() or necked(). `before` has the setup's earlier chamfers, and gets this one.
    For an end mill:
    `wallMm` is how high the tallest wall beside it goes, where it passes the flutes, and
    `passMm` the most of it that's cut at once. `shankMm` is where a wall meets a part of
    the tool that's as thick as the cutter or thicker, and `shankDiameterMm` how thick that
    is. All are from the tip, and 0 when there's none. For the others `hitMm` is where the piece
    that meets the part starts, `hitDiameterMm` how thick it is, `partMm` how high the part goes
    there, and `pastEdge` whether a chamfer goes on above the angled edge.
    `why` says why it couldn't be looked at.
    """
    places = row.pop('cuts', None) or []
    plane = row.pop('plane', None)
    mill = 'fluteMm' in tool
    found = {**row, 'kind': 'mill' if mill else 'necked', **{k: tool[k] for k in ('diameterMm', 'fluteMm', 'edgeMm') if k in tool}}
    if row.get('tilts') is not False:
        return {**found, 'why': 'tilts'}
    if row.get('compensation') == 'control':
        return {**found, 'why': 'control'}  # the toolpath is the part's edge, not where the tool goes
    if row.get('holes') and (mill or not places):
        return {**found, 'why': 'cycle'}
    if not places or not plane:
        return {**found, 'why': 'no cuts'}
    earlier = []
    if tool.get('slope') is not None and before is not None:
        # Heights and places only compare when both count from the same zero.
        zero = [round(v, 3) for k in ('x', 'y', 'z', 'origin') for v in plane[k]]
        earlier = [p for z, cuts in before if z == zero for p in cuts]
        before.append((zero, places))
    side = Side(plane, row.get('partTopMm'), setup, deadline)
    if not side.lines_up():
        return {**found, 'why': 'part'}
    try:
        return {**found, **(_beside(places, tool, side, row) if mill else _above_edges(places, tool, side, row, earlier))}
    except Slow:
        return {**found, 'why': 'slow'}


def _beside(places, mill, side, row):
    radius = mill['diameterMm'] / 2 + max(0, row.get('stockToLeaveMm') or 0) + SAME_MM
    past = mill['fluteMm'] + ABOVE
    out = {'wallMm': 0, 'passMm': 0, 'shankMm': 0, 'shankDiameterMm': 0}
    for p in places:
        if not side.touches(p, past, radius):
            continue
        # Only a place that could have more than what's found so far is measured: that's the slow part.
        once = math.inf if p[3] is None else p[3]  # since the pass above it
        if row.get('topMm') is not None and row['topMm'] > p[2]:
            once = min(once, row['topMm'] - p[2])
        taller = side.touches(p, max(past, out['wallMm']), radius)
        if taller or (once > out['passMm'] and side.touches(p, max(past, out['passMm']), radius)):
            wall = side.top(p, past, radius)
            out['wallMm'] = max(out['wallMm'], round(wall, 2))
            out['passMm'] = max(out['passMm'], round(min(wall, once), 2))
    for up, d in mill['above']:
        thicker = d > mill['diameterMm'] + SAME_MM
        if d < mill['diameterMm'] - SAME_MM:
            continue  # ground back: it clears the wall the flutes cut
        if out['shankMm'] and not thicker:
            continue
        if any(side.touches(p, up + ABOVE, max(radius, d / 2 + SAME_MM)) for p in places):
            out.update(shankMm=round(up, 2), shankDiameterMm=round(d, 2))
            if thicker:
                break
    return out


def _above_edges(places, tool, side, row, earlier):
    out = {'hitMm': 0, 'hitDiameterMm': 0, 'partMm': 0, 'pastEdge': False}
    try:
        _look_above(places, tool, side, row, out, earlier)
    except Slow:
        if not out['hitMm']:  # only how high the part goes wasn't finished
            raise
    return out


def _exactly(radius):
    """For touches(), which looks a little further out than it's told."""
    return radius / (1 + GAP)


def _stepped(p, edge, radius, earlier, side):
    """Whether an earlier operation cut the chamfer just above there: the next step up, a bit to the side."""
    if time.monotonic() > side.deadline:
        raise Slow
    return any(ABOVE < q[2] - p[2] <= edge + SAME_MM and math.hypot(q[0] - p[0], q[1] - p[1]) <= max(4, radius + 1) for q in earlier)


def _look_above(places, tool, side, row, out, earlier):
    left = max(0, row.get('stockToLeaveMm') or 0)
    radius, edge, slope = tool['diameterMm'] / 2, tool['edgeMm'], tool['slope']
    highest = side.top_z - min(p[2] for p in places)
    for low, high, d_low, d_high in tool['body']:
        up = low + (ABOVE if slope is None else CHAMFER_ABOVE)
        first = True
        while up < min(high, highest):
            d = d_low if d_high == d_low else d_low + (d_high - d_low) * (up - low) / (high - low)
            # Along a wall is fine, into it isn't: a chamfer at the foot of a wall has the body flush with it.
            into = _exactly(d / 2 + left - SAME_MM)
            for p in places:
                if side.touches(p, max(up, out['partMm']), into, first):
                    if not out['hitMm']:
                        out.update(hitMm=round(low if d_high == d_low else up, 2), hitDiameterMm=round(d, 2))
                    out['partMm'] = round(side.top(p, max(up, out['partMm']), into, first), 2)
            if out['hitMm']:
                return
            first = False
            up += EVERY_THICK if d >= tool['diameterMm'] - SAME_MM and d_high == d_low else EVERY
    if slope is not None:
        # In steps that fit the edge it's fine: the chamfer leans away from the body.
        out['pastEdge'] = any(not _stepped(p, edge, radius, earlier, side) and side.leans(p, edge, radius + left, slope)
                              for p in places if p[3] is None or p[3] > edge + SAME_MM)


class Side:
    """The finished part, seen from the operation's toolpath."""

    def __init__(self, p, part_top, setup, deadline):
        self.top_z = part_top
        self.deadline = deadline
        self.axes, self.origin = (p['x'], p['y'], p['z']), p['origin']
        self.to_model = setup.workCoordinateSystem.asArray()
        self.bodies = [b for m in setup.models for b in _bodies(m)]

    def inside(self, x, y, z):
        a, b, c = self.axes
        o = self.origin
        at = [o[i] + a[i] * x + b[i] * y + c[i] * z for i in range(3)]
        # The setup's matrix moves by mm, though a point in the model is in cm.
        m = self.to_model
        point = adsk.core.Point3D.create(*[(sum(m[4 * i + j] * at[j] for j in range(3)) + m[4 * i + 3]) / 10 for i in range(3)])
        return any(b.pointContainment(point) == adsk.fusion.PointContainment.PointInsidePointContainment for b in self.bodies)

    def lines_up(self):
        """Whether the part's top is where the operation has it. If it isn't, nothing found here can be trusted."""
        if self.top_z is None or not self.bodies:
            return False
        m = self.to_model
        # The tool's direction, and the operation's zero, in the model.
        up = [sum(m[4 * i + j] * self.axes[2][j] for j in range(3)) for i in range(3)]
        zero = [sum(m[4 * i + j] * self.origin[j] for j in range(3)) + m[4 * i + 3] for i in range(3)]
        tops = []
        for b in self.bodies:
            box = b.boundingBox
            low, high = box.minPoint.asArray(), box.maxPoint.asArray()
            tops.append(sum(up[i] * ((high[i] if up[i] > 0 else low[i]) * 10 - zero[i]) for i in range(3)))
        # A box around a part that's at an angle to the tool reaches higher than the part.
        over = max(tops) - self.top_z
        return abs(over) < 0.1 if max(abs(u) for u in up) > 0.9999 else over > -0.1

    def touches(self, cut, up, radius, solid=False):
        """Whether the part is at the tool's side there, or anywhere inside it when `solid`."""
        x, y, z = cut[:3]
        if z + up > self.top_z:
            return False
        if time.monotonic() > self.deadline:
            raise Slow
        turn = 2 * math.pi / DIRECTIONS
        ring = lambda r, n=1: any(self.inside(x + r * math.cos(i * turn), y + r * math.sin(i * turn), z + up) for i in range(0, DIRECTIONS, n))
        if ring(radius + radius * GAP):
            return True
        return solid and (self.inside(x, y, z + up) or any(ring(INSIDE * i, 1 if INSIDE * i > 4 else 3) for i in range(1, math.ceil(radius / INSIDE))))

    def leans(self, cut, up, radius, slope):
        """Whether a chamfer beside the angled edge goes on above `up`, where the edge ends.

        A wall there stands straight up, also at a corner or when the tool cuts a bit into the part. So
        what tells them apart is how much further away the part is 0.2 above than it is 0.1 below.
        """
        x, y, z = cut[:3]
        if z + up + 0.2 > self.top_z:
            return False
        at = lambda turn, r, h: self.inside(x + r * math.cos(turn), y + r * math.sin(turn), z + h)
        for count in (FINE, math.ceil(2 * math.pi * radius / CORNER)):
            if time.monotonic() > self.deadline:
                raise Slow
            low, high = max(0, radius - 1), radius + 0.2 * slope + SAME_MM
            near = [t for t in (2 * math.pi * i / count for i in range(count)) if at(t, high, up + 0.2)]
            while near and high - low > 0.02:
                middle = (low + high) / 2
                low, high = (low, middle) if any(at(t, middle, up + 0.2) for t in near) else (middle, high)
            # A wall is 0.1 * slope closer there, 0.14 at a mitred corner, and a chamfer 0.3.
            if not any(at(t, high - 0.22 * slope, up - 0.1) for t in near):
                return False
        return True

    def top(self, cut, up, radius, solid=False):
        """How far up the wall goes, to about 0.2 mm."""
        low, high = up, self.top_z - cut[2]
        while high - low > 0.2:
            middle = (low + high) / 2
            if self.touches(cut, middle, radius, solid):
                low = middle
            else:
                high = middle
        return high


def _bodies(model):
    body = adsk.fusion.BRepBody.cast(model)
    if body:
        return [body]
    owner = adsk.fusion.Occurrence.cast(model) or adsk.fusion.Component.cast(model)
    if not owner:
        return []
    found = [owner.bRepBodies.item(i) for i in range(owner.bRepBodies.count)]
    children = owner.childOccurrences if adsk.fusion.Occurrence.cast(model) else owner.occurrences
    return found + [b for o in (children or []) for b in _bodies(o)]
