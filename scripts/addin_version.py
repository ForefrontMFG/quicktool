"""The add-in's version number, from QuickTool.manifest.

    python3 scripts/addin_version.py                      # print it
    python3 scripts/addin_version.py --base origin/main   # fail if the add-in changed and its version isn't newer
"""

import json
import subprocess
import sys

ADDIN = 'addin/QuickTool'
MANIFEST = ADDIN + '/QuickTool.manifest'


def git(*args):
    return subprocess.run(['git', *args], check=True, capture_output=True, text=True).stdout


def parts(version):
    return tuple(int(p) for p in version.split('.'))


def main(args):
    with open(MANIFEST, encoding='utf-8') as f:
        version = json.load(f)['version']
    if len(parts(version)) != 3:
        return 'The version has to have three numbers, like 0.2.1.'
    if args[:1] != ['--base']:
        print(version)
        return 0
    base = git('merge-base', args[1], 'HEAD').strip()
    if not git('diff', '--name-only', base, 'HEAD', '--', ADDIN).strip():
        print('The add-in didn\'t change.')
        return 0
    was = json.loads(git('show', '{}:{}'.format(args[1], MANIFEST)))['version']
    if parts(version) <= parts(was):
        return 'The add-in changed, so raise "version" in {} above {}. People only get a change as a new version.'.format(MANIFEST, was)
    print('{} -> {}'.format(was, version))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
