"""Check for Updates: reads QuickTool's releases on GitHub and installs the newest over this add-in.

Plain Python, no Fusion in here (see update_ui.py). It works the way QuickStack's does.
Only the add-in's own files are touched, never its settings. A copy that isn't exactly a
release (your own changes, or a copy from git) is never installed over.
"""

import collections
import hashlib
import io
import json
import os
import re
import urllib.request
import zipfile

REPO = 'ForefrontMFG/quicktool'
API = 'https://api.github.com/repos/{}/releases?per_page=50'.format(REPO)
DOWNLOADS = 'https://github.com/{}/releases/download/'.format(REPO)
PAGE = 'https://github.com/{}/releases/latest'.format(REPO)
TOP = 'QuickTool/'  # the folder everything in the zip is in
MANIFEST = 'QuickTool.manifest'
MUST_HAVE = ('QuickTool.py', MANIFEST, 'qt/__init__.py', 'qt/panel.py')
MAX_BYTES = 20 * 1024 * 1024
MAX_LINES = 12  # of what changed, in one message
TIMEOUT = 8

# notes: what changed, one line each. digest: the zip's sha256, as GitHub gives it.
Release = collections.namedtuple('Release', 'version notes url digest')


class UpdateError(Exception):
    """What to tell the person, as it is."""


def number(text):
    """(0, 2, 1) from '0.2.1' or 'v0.2.1', or None."""
    m = re.match(r'^v?(\d+)\.(\d+)\.(\d+)$', str(text or '').strip())
    return tuple(int(g) for g in m.groups()) if m else None


def version_of(folder):
    with open(os.path.join(folder, MANIFEST), encoding='utf-8') as f:
        return json.load(f)['version']


def note_lines(body):
    """What changed, from a release's text: GitHub lists the pull requests as '* title by @who in link'."""
    found = (re.match(r'^\* (.+) by @\S+ in https?://\S+$', line.strip()) for line in (body or '').splitlines())
    return [m.group(1) for m in found if m]


def releases(data):
    """The releases that can be installed, newest first, from what GitHub answers."""
    out = []
    for r in data if isinstance(data, list) else []:
        v = number(r.get('tag_name'))
        if v is None or r.get('draft') or r.get('prerelease'):
            continue
        version = '.'.join(str(n) for n in v)
        for a in r.get('assets') or []:
            if (a.get('name') == 'QuickTool-{}.zip'.format(version) and a.get('digest')
                    and str(a.get('browser_download_url')).startswith(DOWNLOADS)):
                out.append(Release(version, note_lines(r.get('body')), a['browser_download_url'], a['digest']))
                break
    return sorted(out, key=lambda r: number(r.version), reverse=True)


def whats_new(found, old, new):
    """What changed after version old, up to new, as lines. [] when the releases don't say."""
    lo, hi = number(old), number(new)
    if lo is None or hi is None:
        return []
    lines = ['{}: {}'.format(r.version, n) for r in found if lo < number(r.version) <= hi for n in r.notes]
    return lines if len(lines) <= MAX_LINES else lines[:MAX_LINES] + ['and {} more'.format(len(lines) - MAX_LINES)]


def fetch(url):
    """The bytes at a web address. Nothing about the person or the shop is sent."""
    try:
        ask = urllib.request.Request(url, headers={'User-Agent': 'QuickTool'})
        with urllib.request.urlopen(ask, timeout=TIMEOUT) as r:
            data = r.read(MAX_BYTES + 1)
    except (OSError, ValueError) as ex:
        raise UpdateError('GitHub couldn\'t be reached ({}).'.format(ex))
    if len(data) > MAX_BYTES:
        raise UpdateError('What GitHub sent is too big to be QuickTool.')
    return data


def look(get=fetch):
    """The releases on GitHub, newest first."""
    try:
        return releases(json.loads(get(API).decode('utf-8')))
    except ValueError:
        raise UpdateError('GitHub\'s answer couldn\'t be read.')


def unpack(data, release):
    """{path in the add-in's folder: bytes} of a release's zip, once it's the one GitHub lists."""
    if release.digest != 'sha256:' + hashlib.sha256(data).hexdigest():
        raise UpdateError('The download of {} is damaged or isn\'t the one GitHub lists.'.format(release.version))
    files = {}
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for info in z.infolist():
                if info.is_dir():
                    continue
                name, path = info.filename, info.filename[len(TOP):]
                if (not name.startswith(TOP) or '\\' in name or ':' in name
                        or any(p in ('', '.', '..', '.git') for p in path.split('/'))):
                    raise UpdateError('The download of {} has a file outside QuickTool: {}'.format(release.version, name))
                files[path] = z.read(info)
    except (zipfile.BadZipFile, RuntimeError, EOFError) as ex:
        raise UpdateError('The download of {} couldn\'t be opened ({}).'.format(release.version, ex))
    try:
        complete = all(p in files for p in MUST_HAVE) and json.loads(files[MANIFEST])['version'] == release.version
    except (ValueError, KeyError, TypeError):
        complete = False
    if not complete:
        raise UpdateError('The download of {} isn\'t a complete QuickTool.'.format(release.version))
    return files


def _at(folder, path):
    return os.path.join(folder, *path.split('/'))


def _read(path):
    with open(path, 'rb') as f:
        return f.read()


def changed(folder, files):
    """The files of a release that were changed in the folder. A missing one isn't: the update puts it back."""
    return [p for p, data in sorted(files.items()) if os.path.exists(_at(folder, p)) and _read(_at(folder, p)) != data]


def from_git(folder):
    """Whether the add-in is in a copy from git: then its .git is two folders up, next to `addin`."""
    at = os.path.realpath(folder)
    return any(os.path.exists(os.path.join(at, up, '.git')) for up in ('', '..', os.path.join('..', '..')))


def refusal(folder, current, found):
    """Why this copy can't be updated here, or None. Before anything is downloaded."""
    if from_git(folder):
        return 'This copy is from git, so nothing is installed over it. Get the new version with "git pull", then stop and run QuickTool.'
    if not any(r.version == current for r in found):
        return 'This copy isn\'t one of the releases on GitHub, so it may have its own changes and nothing is installed over it.'
    return None


def backup(folder, paths, to):
    """Zip the files that are about to be changed or taken out."""
    os.makedirs(os.path.dirname(to), exist_ok=True)
    with zipfile.ZipFile(to + '.tmp', 'w', zipfile.ZIP_DEFLATED) as z:
        for path in sorted(paths):
            if os.path.exists(_at(folder, path)):
                z.write(_at(folder, path), TOP + path)
    os.replace(to + '.tmp', to)


def _put(folder, path, data):
    at = _at(folder, path)
    os.makedirs(os.path.dirname(at), exist_ok=True)
    with open(at + '.new', 'wb') as f:
        f.write(data)
    os.replace(at + '.new', at)


def install(folder, old, new, save_to):
    """Put release files `new` over `old` in the folder. If any of it fails, everything is put back."""
    paths = sorted(set(old) | set(new))
    try:
        backup(folder, paths, save_to)
    except OSError as ex:
        raise UpdateError('The version you have couldn\'t be backed up ({}), so nothing was changed.'.format(ex))
    was = {}
    try:
        for path in paths:
            at = _at(folder, path)
            was[path] = _read(at) if os.path.exists(at) else None
            if path in new:
                _put(folder, path, new[path])
            elif was[path] is not None:
                os.remove(at)
    except OSError as ex:
        left = []
        for path, data in was.items():
            at = _at(folder, path)
            try:
                if os.path.exists(at + '.new'):
                    os.remove(at + '.new')
                if data is not None:
                    _put(folder, path, data)
                elif os.path.exists(at):
                    os.remove(at)
            except OSError:
                left.append(path)
        if left:
            raise UpdateError('The update failed ({}) and {} file(s) couldn\'t be put back. Unzip this over the QuickTool '
                              'folder to get the version you had:\n{}'.format(ex, len(left), save_to))
        raise UpdateError('The update failed ({}). The version you had was put back.'.format(ex))


def update(folder, current, found, backups, get=fetch):
    """Install the newest of `found` over version `current`. Returns where the old version is saved."""
    why = refusal(folder, current, found)
    if why:
        raise UpdateError(why)
    have, newest = next(r for r in found if r.version == current), found[0]
    old, new = unpack(get(have.url), have), unpack(get(newest.url), newest)
    own = changed(folder, old)
    if own:
        more = ' and {} more'.format(len(own) - 5) if len(own) > 5 else ''
        raise UpdateError('This copy has its own changes, so nothing was installed over it. Changed: {}{}'.format(', '.join(own[:5]), more))
    save_to = os.path.join(backups, 'QuickTool-{}.zip'.format(current))
    install(folder, old, new, save_to)
    return save_to
