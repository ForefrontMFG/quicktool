"""Check for Updates, with a stand-in for GitHub and Fusion. Run: npm run test:addin"""

import hashlib
import io
import json
import os
import tempfile
import types
import unittest
import zipfile
from unittest import mock

import test_addin  # noqa: F401  the stand-in for adsk, and the path to the add-in
from qt import panel, update_ui, updates as U

BODY = """## What's Changed
* The panel shows pockets by @someone in https://github.com/ForefrontMFG/quicktool/pull/7
* Written by hand, not a pull request
**Full Changelog**: https://github.com/ForefrontMFG/quicktool/compare/v0.2.0...v0.3.0"""


def files(version, **more):
    out = {'QuickTool.py': b'run', 'QuickTool.manifest': json.dumps({'version': version}).encode(),
           'qt/__init__.py': b'', 'qt/panel.py': b'panel ' + version.encode()}
    out.update({k.replace('__', '/') + '.py': v for k, v in more.items()})
    return out


def zipped(contents, top='QuickTool/'):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as z:
        for path, body in contents.items():
            z.writestr(top + path, body)
    return data.getvalue()


def listed(version, data, body=BODY, **more):
    name = 'QuickTool-{}.zip'.format(version)
    return {'tag_name': 'v' + version, 'draft': False, 'prerelease': False, 'body': body, 'assets': [
        {'name': name, 'digest': 'sha256:' + hashlib.sha256(data).hexdigest(),
         'browser_download_url': '{}v{}/{}'.format(U.DOWNLOADS, version, name)}], **more}


class GitHub:
    """Answers for the releases it's given: {version: files}."""

    def __init__(self, versions):
        self.zips = {v: zipped(f) for v, f in versions.items()}
        self.list = [listed(v, z) for v, z in self.zips.items()]

    def __call__(self, url):
        if url == U.API:
            return json.dumps(self.list).encode()
        return self.zips[url.rsplit('QuickTool-', 1)[1][:-4]]


class Folder(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.at = os.path.join(self.dir.name, 'a', 'b', 'QuickTool')
        self.backups = os.path.join(self.dir.name, 'old')

    def put(self, contents):
        for path, data in contents.items():
            at = os.path.join(self.at, *path.split('/'))
            os.makedirs(os.path.dirname(at), exist_ok=True)
            with open(at, 'wb') as f:
                f.write(data)

    def now(self):
        out = {}
        for folder, _, names in os.walk(self.at):
            for n in names:
                at = os.path.join(folder, n)
                with open(at, 'rb') as f:
                    out[os.path.relpath(at, self.at).replace(os.sep, '/')] = f.read()
        return out


class ReadingReleases(unittest.TestCase):
    def test_newest_first_by_number_not_by_text(self):
        found = U.look(GitHub({v: files(v) for v in ('0.9.0', '0.10.0', '0.2.0')}))
        self.assertEqual([r.version for r in found], ['0.10.0', '0.9.0', '0.2.0'])
        self.assertEqual(found[0].notes, ['The panel shows pockets'])

    def test_leaves_out_what_cant_be_installed(self):
        z = zipped(files('0.3.0'))
        elsewhere = listed('0.3.0', z)
        elsewhere['assets'][0]['browser_download_url'] = 'https://example.com/QuickTool-0.3.0.zip'
        unsigned = listed('0.3.0', z)
        unsigned['assets'][0]['digest'] = None
        bad = [listed('0.3.0', z, draft=True), listed('0.3.0', z, prerelease=True), listed('0.3.0', z, assets=[]),
               listed('0.3.0', z, tag_name='nightly'), elsewhere, unsigned]
        self.assertEqual(U.releases(bad), [])
        self.assertEqual(U.releases({'message': 'rate limited'}), [])

    def test_whats_new_covers_every_version_in_between(self):
        found = [U.Release('0.4.0', ['c'], '', ''), U.Release('0.3.0', ['b'], '', ''), U.Release('0.2.0', ['a'], '', '')]
        self.assertEqual(U.whats_new(found, '0.2.0', '0.4.0'), ['0.4.0: c', '0.3.0: b'])
        many = [U.Release('0.3.0', ['x'] * 20, '', '')]
        self.assertEqual(U.whats_new(many, '0.2.0', '0.3.0')[-1], 'and 8 more')

    def test_an_answer_that_isnt_json(self):
        with self.assertRaisesRegex(U.UpdateError, "couldn't be read"):
            U.look(lambda url: b'<html>')


class Unpacking(unittest.TestCase):
    def release(self, data, version='0.3.0'):
        return U.Release(version, [], '', 'sha256:' + hashlib.sha256(data).hexdigest())

    def test_refuses_a_download_that_isnt_the_listed_one(self):
        data = zipped(files('0.3.0'))
        with self.assertRaisesRegex(U.UpdateError, 'damaged'):
            U.unpack(data + b'x', self.release(data))

    def test_refuses_files_outside_the_folder(self):
        for path in ('../evil.py', 'qt/../../evil.py', '.git/hooks/x', 'a\\b.py', 'C:/x.py'):
            data = zipped({**files('0.3.0'), path: b'x'})
            with self.assertRaisesRegex(U.UpdateError, 'outside QuickTool', msg=path):
                U.unpack(data, self.release(data))
        data = zipped(files('0.3.0'), top='Other/')
        with self.assertRaisesRegex(U.UpdateError, 'outside QuickTool'):
            U.unpack(data, self.release(data))

    def test_refuses_one_that_isnt_complete_or_is_another_version(self):
        part = files('0.3.0')
        del part['qt/panel.py']
        for data in (zipped(part), zipped(files('0.2.9')), zipped({**files('0.3.0'), 'QuickTool.manifest': b'{'})):
            with self.assertRaisesRegex(U.UpdateError, 'complete'):
                U.unpack(data, self.release(data))
        with self.assertRaisesRegex(U.UpdateError, "couldn't be opened"):
            U.unpack(b'not a zip', self.release(b'not a zip'))


class Installing(Folder):
    OLD, NEW = files('0.2.0', qt__gone=b'old'), files('0.3.0', qt__added=b'new')

    def setUp(self):
        super().setUp()
        self.github = GitHub({'0.3.0': self.NEW, '0.2.0': self.OLD})
        self.found = U.look(self.github)

    def update(self):
        return U.update(self.at, '0.2.0', self.found, self.backups, self.github)

    def test_puts_the_new_version_in_and_saves_the_old(self):
        self.put({**self.OLD, 'my notes.txt': b'mine'})
        saved = self.update()
        self.assertEqual(self.now(), {**self.NEW, 'my notes.txt': b'mine'})
        with zipfile.ZipFile(saved) as z:
            self.assertEqual({n: z.read(n) for n in z.namelist()}, {'QuickTool/' + p: d for p, d in self.OLD.items()})

    def test_never_over_your_own_changes(self):
        mine = {**self.OLD, 'qt/panel.py': b'changed here'}
        self.put(mine)
        with self.assertRaisesRegex(U.UpdateError, r'own changes.*qt/panel\.py'):
            self.update()
        self.assertEqual(self.now(), mine)

    def test_never_over_a_copy_from_git_or_an_unknown_version(self):
        self.put(self.OLD)
        self.assertIsNone(U.refusal(self.at, '0.2.0', self.found))
        self.assertIn("isn't one of the releases", U.refusal(self.at, '0.2.5', self.found))
        os.makedirs(os.path.join(self.dir.name, 'a', '.git'))
        self.assertIn('from git', U.refusal(self.at, '0.2.0', self.found))
        with self.assertRaises(U.UpdateError):
            self.update()
        self.assertEqual(self.now(), self.OLD)

    def test_a_failure_halfway_puts_everything_back(self):
        self.put(self.OLD)
        real, done = os.replace, []

        def fails(a, b):
            if b.startswith(self.at):
                done.append(b)
                if len(done) == 3:
                    raise PermissionError('in use')
            real(a, b)
        with mock.patch.object(U.os, 'replace', fails), self.assertRaisesRegex(U.UpdateError, 'was put back'):
            self.update()
        self.assertEqual(self.now(), self.OLD)

    def test_changes_nothing_without_a_backup(self):
        self.put(self.OLD)
        with open(self.backups, 'w'):  # a file where the folder should go
            pass
        with self.assertRaisesRegex(U.UpdateError, 'nothing was changed'):
            self.update()
        self.assertEqual(self.now(), self.OLD)


class InFusion(Folder):
    def setUp(self):
        super().setUp()
        self.ui = mock.Mock()
        self.put(files('0.2.0'))
        buttons = types.SimpleNamespace(YesNoButtonType=1)
        for p in (mock.patch.object(update_ui, '_ui', lambda: self.ui), mock.patch.object(update_ui, 'FOLDER', self.at),
                  mock.patch.object(update_ui, 'BACKUPS', self.backups), mock.patch.object(update_ui, 'restart'),
                  mock.patch.object(panel, 'app_is_up', lambda: False),
                  mock.patch.object(panel, 'SETTINGS_PATH', os.path.join(self.dir.name, 's.json')),
                  mock.patch.object(update_ui.adsk.core, 'MessageBoxButtonTypes', buttons, create=True),
                  mock.patch.object(update_ui.adsk.core, 'DialogResults', types.SimpleNamespace(DialogYes=2), create=True)):
            p.start()
            self.addCleanup(p.stop)

    def check(self, *versions, answer=2):
        github = GitHub({v: files(v) for v in versions})
        self.ui.messageBox.return_value = answer
        look, update = U.look, U.update
        with mock.patch.object(U, 'look', lambda: look(github)), \
                mock.patch.object(U, 'update', lambda *a: update(*a, get=github)):
            update_ui.check()
        return self.ui.messageBox.call_args[0][0]

    def test_says_what_changed_installs_on_yes_and_restarts(self):
        said = self.check('0.3.0', '0.2.0')
        self.assertIn('QuickTool 0.3.0 is out. You have 0.2.0.', said)
        self.assertIn('• 0.3.0: The panel shows pockets', said)
        self.assertEqual(U.version_of(self.at), '0.3.0')
        update_ui.restart.assert_called_once()

    def test_no_means_no(self):
        self.check('0.3.0', '0.2.0', answer=3)
        self.assertEqual(U.version_of(self.at), '0.2.0')
        update_ui.restart.assert_not_called()

    def test_nothing_newer(self):
        self.assertIn("That's the newest version.", self.check('0.2.0'))
        self.assertIn('The newest release is 0.1.0.', self.check('0.1.0'))
        update_ui.restart.assert_not_called()

    def test_own_changes_say_how_to_do_it_by_hand(self):
        self.put({'qt/panel.py': b'mine'})
        said = self.check('0.3.0', '0.2.0')
        self.assertIn("wasn't installed", said)
        self.assertIn(U.PAGE, said)
        update_ui.restart.assert_not_called()

    def test_news_only_for_a_newer_version_also_when_github_is_out(self):
        found = U.look(GitHub({v: files(v) for v in ('0.3.0', '0.2.0')}))
        self.assertIn('• 0.3.0: The panel shows pockets', update_ui.news('0.2.0', '0.3.0', lambda: found))
        self.assertIsNone(update_ui.news('0.3.0', '0.2.0', lambda: found))
        self.assertIsNone(update_ui.news(None, '0.2.0', lambda: found))

        def out():
            raise U.UpdateError('no')
        self.assertEqual(update_ui.news('0.2.0', '0.3.0', out), 'QuickTool 0.3.0 is running now.')

    def test_news_is_said_once_and_not_on_the_first_install(self):
        with mock.patch.object(update_ui.threading, 'Thread') as thread:
            update_ui._look_for_news()
            thread.assert_not_called()
            self.put({'QuickTool.manifest': b'{"version": "0.3.0"}'})
            update_ui._look_for_news()
            self.assertEqual(thread.call_args[1]['args'], ('0.2.0', '0.3.0'))
            update_ui._look_for_news()
            self.assertEqual(thread.call_count, 1)


class ThisCopy(unittest.TestCase):
    def test_has_everything_a_release_needs(self):
        here = update_ui.FOLDER
        self.assertIsNotNone(U.number(U.version_of(here)))
        for path in U.MUST_HAVE + ('quicktool_restart.py',):
            self.assertTrue(os.path.exists(os.path.join(here, *path.split('/'))), path)


if __name__ == '__main__':
    unittest.main()
