"""How deep the open document's tools go. Doesn't change the document.

Fusion posts them with depths.cps into a temporary folder, and this reads that
file back. Nothing is written where programs are posted.
"""

import json
import os
import tempfile
import time

import adsk.cam
import adsk.core

from . import doc_read, doc_walls

DRILLS = ('drill', 'spot drill')
# The page asks for a restart when an older add-in leaves one out.
READS = ['drills', 'end mills', 'taps', 'necked tools']
WAIT_SECONDS = 2
# Fusion stands still while this looks at the part. Necks take longer, so they don't use up the end mills' time.
LOOK_SECONDS = {'mill': 8, 'necked': 4}
_POST = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'depths.cps')


def read_depths(wanted):
    """Every operation with a tool this knows, in the wanted setups (all when empty).

    `unread` has the ones without an up-to-date toolpath, and any Fusion couldn't post.
    """
    doc, cam = doc_read.open_cam()
    setups = [cam.setups.item(i) for i in range(cam.setups.count)]
    missing = [name for name in wanted if name not in [s.name for s in setups]]
    if missing:
        raise doc_read.DocError('The document has no setup ' + ', '.join('"' + m + '"' for m in missing) + ' any more. Run Check again.')
    operations, unread = [], []
    looked = dict.fromkeys(LOOK_SECONDS, 0)
    for setup in setups:
        if wanted and setup.name not in wanted:
            continue
        before = []  # what this setup's chamfers cut so far, for one done in several operations
        rows = []
        for kind, batch in _batches(_ready(setup, unread)):
            try:
                posted = _post(cam, [op for op, _, _ in batch.values()])
            except Exception:
                posted = []
            rows += [(row, kind, batch) for row in posted]
            names = [row.get('operation') for row in posted]
            unread += [{'setup': setup.name, 'operation': name, 'why': 'failed'} for name in batch if name not in names]
        # In the order they run, which the batches aren't: a chamfer goes by the ones before it.
        rows.sort(key=lambda r: r[2].get(r[0].get('operation'), (None, {}, 0))[2])
        for row, kind, batch in rows:
            if kind == 'tap':
                row = {**row, **batch.get(row.get('operation'), (None, {}))[1]}
            elif kind in LOOK_SECONDS:
                start = time.monotonic()
                row = _with_wall(row, batch, setup, start + LOOK_SECONDS[kind] - looked[kind], before)
                looked[kind] += time.monotonic() - start
            operations.append({'setup': setup.name, **row})
    return {'documentName': doc.name, 'documentId': doc_read.document_id(doc), 'reads': READS, 'operations': operations, 'unread': unread}


def _with_wall(row, batch, setup, deadline, before):
    try:
        return doc_walls.read(row, batch[row.get('operation')][1], setup, deadline, before)
    except Exception:
        return {'operation': row.get('operation'), 'toolNumber': row.get('toolNumber'), 'why': 'failed'}


def _batches(ops):
    """(kind, its operations by name, with their place in the order), each name once per batch: the post only gives back names, and Fusion allows one twice.

    Each kind goes apart, so one that can't be posted doesn't take the others with it.
    """
    batches = []
    for i, (op, kind, sizes) in enumerate(ops):
        batch = next((b for k, b in batches if k == kind and op.name not in b), None)
        if batch is None:
            batch = {}
            batches.append((kind, batch))
        batch[op.name] = (op, sizes, i)
    return batches


def _kind(tool):
    """What to check it as, and the sizes the post doesn't give. None when it isn't checked."""
    if tool.get('type') in DRILLS:
        return 'drill', {}
    for kind, read in (('tap', doc_walls.tap), ('mill', doc_walls.end_mill), ('necked', doc_walls.necked)):
        sizes = read(tool)
        if sizes:
            return kind, sizes
    return None


def _ready(setup, unread):
    """(operation, its kind, its sizes), for the ones with a toolpath."""
    ready = []
    ops = setup.allOperations
    for k in range(ops.count):
        op = ops.item(k)
        tool = getattr(op, 'tool', None)
        if tool is None or getattr(op, 'isSuppressed', False):
            continue
        known = _kind(json.loads(tool.toJson()))
        if known is None:
            continue
        if op.hasToolpath and op.isToolpathValid:
            ready.append((op, *known))
        else:
            unread.append({'setup': setup.name, 'operation': op.name, 'why': 'toolpath'})
    return ready


def _post(cam, ops):
    chosen = adsk.core.ObjectCollection.create()
    for op in ops:
        chosen.add(op)
    with tempfile.TemporaryDirectory() as folder:
        job = adsk.cam.PostProcessInput.create('depths', _POST, folder, adsk.cam.PostOutputUnitOptions.MillimetersOutput)
        job.isOpenInEditor = False
        if not cam.postProcess(chosen, job):
            return []
        path = os.path.join(folder, 'depths.txt')
        until = time.monotonic() + WAIT_SECONDS
        while True:
            lines = _lines(path)
            if lines and lines[-1] == 'END':
                return [json.loads(line) for line in lines[:-1]]
            if time.monotonic() > until:
                return []
            time.sleep(0.05)


def _lines(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding='ascii') as f:
        return f.read().split('\n')[:-1]
