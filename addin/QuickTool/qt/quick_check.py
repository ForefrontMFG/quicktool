"""The quick check: what to put in and take out for the open document, straight from Fusion
and the machine, without the tooling app or its database.

It started as ToolSwap. It only knows what Fusion and the machine's tool table say: no library,
no builds, nothing remembered. Nothing here imports adsk, so read_machine can run on its own
thread (a slow machine must not freeze Fusion) and all of it can be tested on its own.
Nothing here writes to the machine.
"""

import csv
import http.client
import io
import os
import re
import time
import urllib.request

TIMEOUT_SECONDS = 5
LENGTH_TOLERANCE_MM = 2.0
DIAMETER_TOLERANCE_MM = 0.5
OLD_FILE_SECONDS = 12 * 3600

DEFAULTS = {'connection': 'haas-mtconnect', 'host': '', 'port': 8082, 'pockets': 30, 'probe': 1, 'jobFirst': 2, 'jobLast': 20}


class CheckError(Exception):
    """Something the person can fix: shown to them as it is."""


def clean_settings(data):
    """The settings from the page or the settings file, with the default for anything that isn't right."""
    data = data if isinstance(data, dict) else {}
    out = dict(DEFAULTS)
    if data.get('connection') in ('haas-mtconnect', 'csv'):
        out['connection'] = data['connection']
    if isinstance(data.get('host'), str):
        out['host'] = data['host'].strip()
    for key, low in (('port', 1), ('pockets', 1), ('probe', 0), ('jobFirst', 1), ('jobLast', 1)):
        value = data.get(key)
        if type(value) is int and value >= low:
            out[key] = value
    return out


# --- The machine ---------------------------------------------------------------

def _tool(number, pocket, length, diameter):
    """pocket: a number, 'SPINDLE', or None when the tool isn't in the changer."""
    return {'number': number, 'pocket': pocket, 'lengthMm': length, 'diameterMm': diameter}


def parse_haas(xml):
    """A Haas's MTConnect /current: lists with one value per tool number. Raises when one isn't whole."""
    def values(item, name):
        m = re.search(r'dataItemId="' + item + r'"[^>]*name="' + name + r'"[^>]*>([^<]*)</', xml)
        if not m:
            raise CheckError('The machine\'s answer has no tool table in it. Is it a Haas with MTConnect on?')
        return [v.strip() for v in m.group(1).split(',')]

    ids = values('toolid', 'TOOL_ASSET_ID')
    lists = [values('pocket', 'Pocket'), values('lengthgeo', 'LengthGeometry'), values('actualdiam', 'ActualDiameter')]
    try:
        if any(len(v) != len(ids) for v in lists):
            raise ValueError
        tools = []
        for number, pocket, length, diameter in zip(ids, *lists):
            pocket = int(pocket)
            tools.append(_tool(int(number), 'SPINDLE' if pocket == 0 else pocket if pocket > 0 else None, float(length), float(diameter)))
        return tools
    except ValueError:
        raise CheckError('The machine didn\'t report every tool. Try again in a moment.')


def parse_csv(text):
    """A tool file: columns tool, pocket, length_mm, and measured_diameter_mm if there is one."""
    rows = list(csv.DictReader(io.StringIO(text.lstrip('\ufeff'))))
    rows = [{(k or '').strip().lower(): (v or '').strip() for k, v in row.items() if not isinstance(v, list)} for row in rows]
    if not rows or any(c not in rows[0] for c in ('tool', 'pocket', 'length_mm')):
        raise CheckError('The tool file needs the columns tool, pocket and length_mm.')
    tools = []
    for line, row in enumerate(rows, 2):
        try:
            at = row['pocket'].lower()
            tools.append(_tool(int(row['tool']), 'SPINDLE' if at == 'spindle' else int(at) if at else None,
                               float(row['length_mm']), float(row.get('measured_diameter_mm') or 0)))
        except ValueError:
            raise CheckError('Line {} of the tool file can\'t be read.'.format(line))
    return tools


def read_machine(settings):
    """The machine's tool table. Slow: run it on a thread."""
    host = settings['host']
    if not host:
        raise CheckError('Fill in where the machine is first.')
    if settings['connection'] == 'csv':
        try:
            if time.time() - os.path.getmtime(host) > OLD_FILE_SECONDS:
                raise CheckError('The tool file is more than 12 hours old. Export it again.')
            with open(host, encoding='utf-8') as f:
                return parse_csv(f.read())
        except OSError:
            raise CheckError('Can\'t read the tool file ' + host)
    try:
        with urllib.request.urlopen('http://{}:{}/current'.format(host, settings['port']), timeout=TIMEOUT_SECONDS) as r:
            xml = r.read().decode('utf-8', 'replace')
    except (OSError, ValueError, http.client.HTTPException):
        raise CheckError('The machine at {}:{} doesn\'t answer. Is it on, and is the address right?'.format(host, settings['port']))
    return parse_haas(xml)


# --- The document ----------------------------------------------------------------

def required_tools(check):
    """Each tool of doc_read.read_check: its number, name, setups, and length and diameter in mm."""
    out = []
    for entry in check['tools']:
        tool = entry['tool']
        geometry = tool.get('geometry') or {}
        scale = 25.4 if tool.get('unit') == 'inches' else 1.0

        def mm(name):
            value = geometry.get(name)
            return value * scale if isinstance(value, (int, float)) and value > 0 else None

        out.append({
            'number': int((tool.get('post-process') or {}).get('number') or 0),
            'name': tool.get('description') or tool.get('product-id') or 'No description',
            'setups': entry['setups'],
            'lengthMm': mm('assemblyGaugeLength'),
            'diameterMm': mm('DC'),
        })
    return out


# --- The comparison ----------------------------------------------------------------

def _differ(a, b, tolerance):
    """Both known, and further apart than the tolerance."""
    return bool(a and b and abs(a - b) > tolerance)


def _same_tool(a, b):
    return not _differ(a['lengthMm'], b['lengthMm'], LENGTH_TOLERANCE_MM) and not _differ(a['diameterMm'], b['diameterMm'], DIAMETER_TOLERANCE_MM)


def compare(machine, required, settings):
    """What to load, swap, check and take out.

    A permanent tool's number says which tool it is. A job number (T2 to T20, say) is used again
    for every job, so there the length and diameter have to fit as well. The probe is left alone.
    """
    probe = settings['probe']
    is_job = lambda n: settings['jobFirst'] <= n <= settings['jobLast']
    inside = {t['number']: t for t in machine if t['pocket'] is not None and t['number'] != probe}

    wanted, conflicts = {}, {}
    for tool in required:
        n = tool['number']
        if n == probe and n != 0:
            continue
        first = wanted.setdefault(n, tool)
        if first is not tool and not _same_tool(first, tool):
            names = conflicts.setdefault(n, [first['name']])
            if tool['name'] not in names:
                names.append(tool['name'])
    unnumbered = [t for t in required if t['number'] == 0]
    wanted.pop(0, None)
    conflicts.pop(0, None)

    load, swap, unsure = [], [], []
    for n, tool in sorted(wanted.items()):
        now = inside.get(n)
        line = {'number': n, 'name': tool['name']}
        if now is None:
            load.append(line)
        elif n in conflicts:
            continue  # said on its own
        elif is_job(n):
            if not now['lengthMm'] or not tool['lengthMm']:
                unsure.append(line)
            elif not _same_tool(now, tool):
                swap.append(dict(line, machineMm=round(now['lengthMm'], 2), fusionMm=round(tool['lengthMm'], 2)))

    done = sorted(n for n in inside if is_job(n) and n not in wanted)
    spare = sorted((n for n in inside if not is_job(n) and n not in wanted), reverse=True)
    # The spindle holds one as well. The probe keeps its place when it's in.
    probe_in = any(t['number'] == probe and t['pocket'] is not None for t in machine)
    room = settings['pockets'] + 1 - (1 if probe_in else 0)
    over = len(inside) - len(done) + len(load) - room
    take = sorted(spare[:max(0, over)])
    return {
        'load': load,
        'swap': swap,
        'unsure': unsure,
        'conflicts': [{'number': n, 'names': names} for n, names in sorted(conflicts.items())],
        'unnumbered': [t['name'] for t in unnumbered],
        'doneWith': done,
        'makeRoom': take,
        'short': max(0, over - len(take)),
        'ready': not (load or swap or unsure or conflicts or unnumbered),
    }
