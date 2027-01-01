/**
 * Not a machine post. Writes how deep each operation really goes, one JSON line
 * per operation, for doc_depths.py. A generated toolpath is the only place
 * Fusion has the finished number: the heights on the operation are often "from
 * hole top" with nothing filled in. For milling it also writes where the tool
 * cut, so doc_walls.py can look for the part's walls beside it.
 */
description = "QuickTool depths";
vendor = "QuickTool";
extension = "txt";
capabilities = CAPABILITY_MILLING;
tolerance = spatial(0.002, MM);
allowHelicalMoves = true;
allowedCircularPlanes = undefined;
minimumCircularRadius = spatial(0.01, MM);
maximumCircularRadius = spatial(1000, MM);
minimumCircularSweep = toRad(0.01);
maximumCircularSweep = toRad(350);

var STEP = 2; // mm between the places noted along a line
var MOST = 20000; // places remembered before every second one is dropped
var LOWEST = 1500; // places written from the bottom of the cut, where the wall beside the tool is tallest
var OTHERS = 1000; // and from the rest of it

var KINDS = {};
KINDS[TOOL_DRILL] = "drill";
KINDS[TOOL_DRILL_SPOT] = "spot";
KINDS[TOOL_TAP_RIGHT_HAND] = "tap";
KINDS[TOOL_TAP_LEFT_HAND] = "tap";

var found;

/** Plain ASCII, so the file reads the same whatever the computer's character set. */
function line(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, function (c) {
    return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
  });
}

function onSection() {
  found = {
    operation: hasParameter("operation-comment") ? getParameter("operation-comment") : "",
    toolNumber: tool.number,
    kind: KINDS[tool.type] || "other",
    diameterMm: tool.diameter,
    shaftMm: tool.shaftDiameter,
    fluteMm: tool.fluteLength,
    shoulderMm: tool.shoulderLength,
    tipAngle: tool.taperAngle,
    holes: 0
  };
  cuts = [];
  every = 1;
  passed = 0;
  lowest = Infinity;
}

var cuts;
var every;
var passed;
var lowest;

// What kind of move a place was noted on.
var ROUGH = 0;
var FINISH = 1;
var RAMP = 2;
var MOVES = {};
MOVES[MOVEMENT_CUTTING] = ROUGH;
MOVES[MOVEMENT_REDUCED] = ROUGH;
MOVES[MOVEMENT_FINISH_CUTTING] = FINISH;
MOVES[MOVEMENT_RAMP] = RAMP;
MOVES[MOVEMENT_RAMP_HELIX] = RAMP;
MOVES[MOVEMENT_RAMP_PROFILE] = RAMP;
MOVES[MOVEMENT_RAMP_ZIG_ZAG] = RAMP;

function note(p) {
  lowest = Math.min(lowest, p.z);
  if (++passed % every !== 0) {
    return;
  }
  cuts.push({ x: p.x, y: p.y, z: p.z, move: MOVES[movement] });
  if (cuts.length >= MOST) { // a long surface toolpath
    cuts = cuts.filter(function (_, i) { return i % 2 === 0; });
    every *= 2;
  }
}

function onLinear(x, y, z, feed) {
  if (MOVES[movement] === undefined || found.kind !== "other") {
    return;
  }
  var from = getCurrentPosition();
  var move = Vector.diff(new Vector(x, y, z), from);
  var n = Math.max(1, Math.min(1000, Math.ceil(move.length / STEP)));
  for (var i = 1; i <= n; ++i) {
    note(Vector.sum(from, Vector.product(move, i / n)));
  }
}

function onCircular(clockwise, cx, cy, cz, x, y, z, feed) {
  if (MOVES[movement] === undefined || found.kind !== "other") {
    return;
  }
  var n = Math.max(2, Math.min(1000, Math.ceil(getCircularSweep() / toRad(30)), Math.ceil(getCircularSweep() * getCircularRadius() / STEP)));
  for (var i = 1; i <= n; ++i) {
    note(getPositionU(i / n));
  }
}

/** At most `most` of them, spread evenly. */
function some(list, most) {
  var step = Math.max(1, list.length / most);
  var out = [];
  for (var i = 0; i < list.length; i += step) {
    out.push(list[Math.floor(i)]);
  }
  return out;
}

/**
 * How far above a place the tool cut there before: one pass. Undefined when it
 * didn't. A finishing pass can go down all at once after roughing in steps, so
 * only the same kind of move counts, or a ramp along the same path: a helix in
 * the middle of a pocket hasn't cut its wall.
 */
function cutsAbove() {
  var NEAR = Math.max(4, STEP * every, tool.diameter / 2);
  var SAME_PATH = 0.5;
  var cells = {};
  cuts.forEach(function (q, i) {
    var last = cuts[i - 1];
    q.last = last && last.move === q.move && Math.sqrt(Math.pow(q.x - last.x, 2) + Math.pow(q.y - last.y, 2)) < 1.5 * STEP * every ? last : q;
    var key = Math.floor(q.x / NEAR) + " " + Math.floor(q.y / NEAR);
    (cells[key] = cells[key] || []).push(q);
  });
  /** From the place to the line between two places noted after each other, seen from above. */
  var away = function (p, q) {
    var dx = q.x - q.last.x;
    var dy = q.y - q.last.y;
    var long = dx * dx + dy * dy;
    var t = long > 0 ? Math.max(0, Math.min(1, ((p.x - q.last.x) * dx + (p.y - q.last.y) * dy) / long)) : 0;
    return Math.sqrt(Math.pow(p.x - q.last.x - t * dx, 2) + Math.pow(p.y - q.last.y - t * dy, 2));
  };
  return function (p) {
    var least;
    for (var i = -1; i <= 1; ++i) {
      for (var j = -1; j <= 1; ++j) {
        (cells[(Math.floor(p.x / NEAR) + i) + " " + (Math.floor(p.y / NEAR) + j)] || []).forEach(function (q) {
          var up = q.z - p.z;
          if (up <= 0.1 || up >= least || (q.move !== p.move && q.move !== RAMP && p.move !== RAMP)) {
            return;
          }
          if (away(p, q) <= (q.move === p.move ? NEAR : SAME_PATH)) {
            least = up;
          }
        });
      }
    }
    return least;
  };
}

function noteCuts() {
  // An operation's own numbers may be in the document's unit, the tool's are in mm.
  var scale = tool.diameter / getParameter("operation:tool_diameter");
  var number = function (name) {
    var value = hasParameter(name) ? getParameter(name) : undefined;
    return typeof value === "number" && isFinite(value * scale) ? value * scale : undefined;
  };
  var text = function (name) { return hasParameter(name) ? String(getParameter(name)) : ""; };
  var xyz = function (v) { return [v.x, v.y, v.z]; };
  var plane = currentSection.workPlane;
  found.strategy = text("operation-strategy");
  found.tilts = currentSection.isMultiAxis();
  found.compensation = text("operation:compensationType");
  // The others ("from hole top", "from contour") come without the height they mean.
  found.topMm = /^from (stock|surface|point)/.test(text("operation:topHeight_mode")) ? number("operation:topHeight_value") : undefined;
  found.partTopMm = number("operation:surfaceZHigh");
  found.stepdownMm = number("operation:maximumStepdown");
  found.stockToLeaveMm = number("operation:stockToLeave");
  found.lowestMm = isFinite(lowest) ? lowest : undefined;
  found.plane = { x: xyz(plane.right), y: xyz(plane.up), z: xyz(plane.forward), origin: xyz(currentSection.workOrigin) };
  // Most cuts are shallower than the flutes, and then no wall can reach past them. A chamfer mill's
  // flute length can be typed in longer than its angle, which is what counts there.
  var shallow = tool.type !== TOOL_MILLING_CHAMFER && found.partTopMm - lowest <= tool.fluteLength;
  var atBottom = cuts.filter(function (p) { return p.z < lowest + 0.05; });
  var higher = cuts.filter(function (p) { return p.z >= lowest + 0.05; });
  var written = shallow ? cuts.slice(0, 1) : some(atBottom, LOWEST).concat(some(higher, OTHERS));
  var above = shallow ? function () {} : cutsAbove();
  var round = function (n) { return n === undefined ? null : Math.round(n * 1000) / 1000; };
  found.cuts = written.map(function (p) { return [round(p.x), round(p.y), round(p.z), round(above(p))]; });
}

function onCyclePoint(x, y, z) {
  found.holes += 1;
  if (found.depthMm === undefined || cycle.depth > found.depthMm) {
    found.cycle = cycleType;
    found.depthMm = cycle.depth;
    found.peckMm = cycle.incrementalDepth;
  }
  // A chamfer mill in a drilling cycle: z is the bottom of the hole. In a milling cycle the tool goes around that point.
  if (found.kind === "other" && !/milling/.test(cycleType)) {
    note(new Vector(x, y, z));
  }
}

function onSectionEnd() {
  if (found.kind === "other") {
    noteCuts();
  }
  writeln(line(found)); // also without a drilling cycle: a spot drill can run a chamfer
}

function onClose() {
  writeln("END"); // the file is complete
}

// Everything else a toolpath can hold is left out.
function onOpen() {}
function onParameter() {}
function onCommand() {}
function onDwell() {}
function onRadiusCompensation() {}
function onSpindleSpeed() {}
function onRapid() {}
function onRapid5D() {}
function onLinear5D() {}
