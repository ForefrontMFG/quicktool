"""The docked panel: one palette that shows the tooling app's /panel page.

A thin client: the page does the work and talks to the
app; this file docks the palette, keeps it there, and answers the page's
requests to read the document, write Prepare's numbers, start a
QuickStack command or open a page in the browser. When the app isn't running it
shows its own page instead, with the quick check (quick_check.py).

Fusion deletes every add-in palette when the workspace changes (Design ->
Manufacture), so the panel is put back when the new workspace is active. It
stays closed once the person closes it, until they press the button again.
"""

import json
import os
import socket
import threading
import time
import traceback
import webbrowser

import adsk.core

from . import doc_depths, doc_read, doc_write, quick_check

PALETTE_ID = 'QuickTool_Panel'
PALETTE_NAME = 'QuickTool'
CMD_ID = 'QuickTool_ShowPanel'
RELOAD_EVENT_ID = 'QuickTool_Reload'
FIT_EVENT_ID = 'QuickTool_Fit'
QUICK_EVENT_ID = 'QuickTool_QuickCheck'
UPDATE_CMD_ID = 'QuickTool_Update'  # update_ui.py
APP_HOST, APP_PORT = 'localhost', 3100
APP_URL = 'http://{}:{}'.format(APP_HOST, APP_PORT)
QUIT_SECONDS = 10
WIDTH, MIN_WIDTH, MIN_HEIGHT = 400, 340, 300
GAP = 48  # left free under the panel: Fusion shows a selection's length down there
NO_LIMIT = 10_000  # Fusion won't take 0, though its documentation says it clears the limit
FOLDED_WIDTH = 116  # the button strip, wide enough for Fusion's header with its close button

# QuickStack's commands the panel may start (LathenMill/QuickStack): the everyday ones.
FIXTURE_COMMANDS = ['QuickStack_NewJob', 'QuickStack_Orient', 'QuickStack_AdjustStock', 'QuickStack_SoftJaws',
                    'QuickStack_Studs']

# Pages the panel may open in the browser.
OPEN_PATHS = ('/rtas', '/machine', '/changeovers', '/components')

_HERE = os.path.dirname(os.path.abspath(__file__))
SETTINGS_PATH = os.path.join(os.path.expanduser('~'), '.quicktool-panel.json')

# Fusion drops handlers Python has garbage-collected.
_handlers = []
_palette_handlers = []
_switching = False
_closed_at = None
_above = 170  # room Fusion keeps above the docked panel; limit_height corrects it


def _app():
    return adsk.core.Application.get()


def _ui():
    return _app().userInterface


def _log(text):
    _app().log('QuickTool panel: ' + text)


# --- Settings: whether the panel is open or folded, and its width when it isn't folded

def settings():
    try:
        with open(SETTINGS_PATH) as f:
            saved = json.load(f)
        return saved if isinstance(saved, dict) else {}
    except Exception:
        return {}


def save_settings(**changes):
    try:
        merged = {**settings(), **changes}
        with open(SETTINGS_PATH, 'w') as f:
            json.dump(merged, f)
    except Exception:
        _log('could not save settings\n' + traceback.format_exc())


def is_wanted():
    return bool(settings().get('open', True))


def set_wanted(value):
    save_settings(open=bool(value))


def is_folded():
    return bool(settings().get('folded', False))


def full_width():
    width = settings().get('width')
    return width if type(width) is int and width >= MIN_WIDTH else WIDTH


def gap():
    saved = settings().get('gap')
    return saved if type(saved) is int and saved >= 0 else GAP


# --- The page ----------------------------------------------------------------

def app_is_up():
    try:
        with socket.create_connection((APP_HOST, APP_PORT), timeout=0.5):
            return True
    except OSError:
        return False


def page_url():
    if app_is_up():
        return APP_URL + '/panel'
    return 'file:///' + os.path.join(_HERE, 'quick_check.html').replace('\\', '/').lstrip('/')


def fit(palette):
    """Give the panel its width: the button strip when folded, else what it was before."""
    if is_folded() and app_is_up():  # the "app isn't running" page needs the room
        palette.setMinimumSize(FOLDED_WIDTH, MIN_HEIGHT)
        palette.width = FOLDED_WIDTH
    else:
        if palette.width < MIN_WIDTH:
            palette.width = full_width()
        palette.setMinimumSize(MIN_WIDTH, MIN_HEIGHT)
    if is_docked(palette):
        limit_height(palette, full_height(palette) - gap())
    else:
        palette.setMaximumSize(NO_LIMIT, NO_LIMIT)  # a floating panel is sized by its own edges


def is_docked(palette):
    return palette.dockingState != adsk.core.PaletteDockingStates.PaletteDockStateFloating


def full_height(palette):
    """How tall the docked panel is when nothing holds it back. Leaves it that tall."""
    palette.setMaximumSize(NO_LIMIT, NO_LIMIT)
    return palette.height


def limit_height(palette, height):
    """Make the docked panel this tall. Fusion ignores a docked panel's height but keeps to its
    maximum, which also counts the room above the panel (the view cube)."""
    global _above
    height = max(MIN_HEIGHT, height)
    limit = height + _above
    for _ in range(3):  # twice when the first try left it as tall as it can get
        palette.setMaximumSize(NO_LIMIT, limit)
        off = height - palette.height
        if off == 0:
            _above = limit - height
            return
        limit += off


def show():
    """Open the panel docked on the right, or bring it back if it's hidden."""
    palette = _ui().palettes.itemById(PALETTE_ID)
    if palette:
        palette.isVisible = True
        fit(palette)
        push('documentChanged')  # it missed any switch while it was hidden
        return
    unlisten(_palette_handlers)
    palette = _ui().palettes.add(
        PALETTE_ID, PALETTE_NAME, page_url(),
        True,   # isVisible
        True,   # showCloseButton
        True,   # isResizable
        full_width(), 700,
        True)   # useNewWebBrowser: needed for adsk.fusionSendData
    listen(palette.incomingFromHTML, adsk.core.HTMLEventHandler, _on_html, _palette_handlers)
    listen(palette.closed, adsk.core.UserInterfaceGeneralEventHandler, _on_closed, _palette_handlers)
    palette.dockingOption = adsk.core.PaletteDockingOptions.PaletteDockOptionsToVerticalOnly
    palette.dockingState = adsk.core.PaletteDockingStates.PaletteDockStateRight
    fit(palette)


def push(action, data=None):
    """Tell the page something changed. Nothing happens when it's closed."""
    palette = _ui().palettes.itemById(PALETTE_ID)
    if palette and palette.isVisible:
        palette.sendInfoToHTML(action, json.dumps(data or {}))


# --- What the page can ask for -------------------------------------------------

def _get_setups(data):
    return doc_read.read_setups()


def _get_check(data):
    return doc_read.read_check([str(s) for s in data.get('setups', [])])


def _get_depths(data):
    return doc_depths.read_depths([str(s) for s in data.get('setups', [])])


def _get_library(data):
    return doc_read.read_library()


def _apply_numbers(data):
    # Writing under an open dialog (the tool editor, a command) could be undone by it.
    active = _ui().activeCommand
    if active and active != 'SelectCommand':
        raise doc_read.DocError('Finish or cancel the command open in Fusion first. Nothing written.')
    result = doc_write.apply_edits(str(data['documentName']), data.get('documentId'), data['edits'])
    if 'error' in result:
        raise doc_read.DocError(result['error'])
    return result


def _get_fixture_commands(data):
    defs = _ui().commandDefinitions
    return {'available': [c for c in FIXTURE_COMMANDS if defs.itemById(c)]}


def _run_fixture_command(data):
    cmd_id = data.get('id')
    if cmd_id not in FIXTURE_COMMANDS:
        raise doc_read.DocError('The panel can\'t start that command.')
    cmd = _ui().commandDefinitions.itemById(cmd_id)
    if not cmd:
        raise doc_read.DocError('QuickStack isn\'t running. Start it in Utilities > Scripts and Add-Ins.')
    cmd.execute()
    return {}


def is_allowed_path(path):
    """One of the app's own pages, and nothing that could leave the app."""
    if not isinstance(path, str) or '\\' in path or '..' in path:
        return False
    return any(path == p or path.startswith(p + '/') or path.startswith(p + '?') for p in OPEN_PATHS)


def _open_page(data):
    path = data.get('path')
    if not is_allowed_path(path):
        raise doc_read.DocError('The panel can\'t open that page.')
    webbrowser.open(APP_URL + path)
    return {}


def _fold(data):
    palette = _ui().palettes.itemById(PALETTE_ID)
    if not palette:
        return {}
    folded = data.get('folded') is True
    if folded and palette.width >= MIN_WIDTH:
        save_settings(width=palette.width)
    save_settings(folded=folded)
    fit(palette)
    return {}


def _height(data):
    """The panel's height, after changing it when the page asks to: {height}, {height, save} or {reset}."""
    palette = _ui().palettes.itemById(PALETTE_ID)
    if not palette:
        return {}
    wanted = data.get('height')
    if data.get('reset') is True:
        save_settings(gap=GAP)
        fit(palette)
    elif type(wanted) in (int, float):
        wanted = max(MIN_HEIGHT, round(wanted))
        if is_docked(palette):
            if data.get('save') is True:
                # Kept as the room left at the bottom, so it holds in another window size.
                save_settings(gap=max(0, full_height(palette) - wanted))
            limit_height(palette, wanted)
        else:
            palette.setMaximumSize(NO_LIMIT, NO_LIMIT)
            palette.height = wanted
    return {'height': palette.height}


def _quick_settings(data):
    """The quick check's settings, after saving the ones the page sends."""
    if data:
        save_settings(quickCheck=quick_check.clean_settings(data))
    return quick_check.clean_settings(settings().get('quickCheck'))


def _quick_check(data):
    """Starts a quick check. The answer comes later, as the 'quickCheck' push with the same id."""
    required = quick_check.required_tools(doc_read.read_check([str(s) for s in data.get('setups', [])]))
    args = (data.get('id'), required, _quick_settings({}))
    threading.Thread(target=_quick_worker, args=args, daemon=True).start()
    return {}


def _quick_worker(check_id, required, config):
    # Not on Fusion's thread: only fireCustomEvent may be used here.
    try:
        answer = {'id': check_id, 'result': quick_check.compare(quick_check.read_machine(config), required, config)}
    except quick_check.CheckError as e:
        answer = {'id': check_id, 'error': str(e)}
    except Exception as e:
        answer = {'id': check_id, 'error': 'The check stopped: {}'.format(e)}
    _app().fireCustomEvent(QUICK_EVENT_ID, json.dumps(answer))


def _on_quick(args):
    push('quickCheck', json.loads(args.additionalInfo))


def _check_updates(data):
    _ui().commandDefinitions.itemById(UPDATE_CMD_ID).execute()  # runs after this request is answered
    return {}


def _app_up(data):
    return {'up': app_is_up()}


def _retry(data):
    if app_is_up():
        # Change the page after this request has been answered, not during it.
        _app().fireCustomEvent(RELOAD_EVENT_ID, '')
    return {}


ACTIONS = {
    'setups': _get_setups,
    'check': _get_check,
    'depths': _get_depths,
    'library': _get_library,
    'apply': _apply_numbers,
    'fixtureCommands': _get_fixture_commands,
    'runFixtureCommand': _run_fixture_command,
    'openPage': _open_page,
    'fold': _fold,
    'height': _height,
    'quickSettings': _quick_settings,
    'quickCheck': _quick_check,
    'appUp': _app_up,
    'checkUpdates': _check_updates,
    'retry': _retry,
}


def answer(action, raw):
    """{"ok": true, "data"} or {"ok": false, "error"}, as JSON."""
    handler = ACTIONS.get(action)
    if not handler:
        return json.dumps({'ok': False, 'error': 'The add-in doesn\'t know "{}". Restart it in Scripts and Add-Ins.'.format(action)})
    try:
        return json.dumps({'ok': True, 'data': handler(json.loads(raw or '{}'))})
    except doc_read.DocError as e:
        return json.dumps({'ok': False, 'error': str(e)})
    except Exception:
        _log(action + ' failed\n' + traceback.format_exc())
        return json.dumps({'ok': False, 'error': 'Fusion couldn\'t do that. The details are in the Text Commands window.'})


# --- Events --------------------------------------------------------------------

def listen(event, base, callback, keep):
    class Handler(base):
        def notify(self, args):
            try:
                callback(args)
            except Exception:
                _log(traceback.format_exc())
    handler = Handler()
    event.add(handler)
    keep.append((event, handler))


def unlisten(keep):
    for event, handler in keep:
        try:
            event.remove(handler)
        except Exception:
            pass  # the palette or event is already gone
    del keep[:]


def _on_html(args):
    if args.action == 'response':  # the page answering a push
        return
    args.returnData = answer(args.action, args.data)


def _on_closed(args):
    # Only the person's own Close counts, not Fusion clearing palettes on a workspace switch.
    global _closed_at
    if not _switching:
        _closed_at = time.monotonic()
        set_wanted(False)


def _on_leaving_workspace(args):
    global _switching
    _switching = True


def _on_workspace(args):
    global _switching
    _switching = False
    if is_wanted():
        show()
    fit_later()
    push('documentChanged')


def _on_document(args):
    fit_later()  # a document without a timeline has a taller view
    push('documentChanged')


def fit_later():
    """Fit again once Fusion has laid out the view: until then it still has the last one's height."""
    _app().fireCustomEvent(FIT_EVENT_ID, '')


def _on_fit(args):
    palette = _ui().palettes.itemById(PALETTE_ID)
    if palette and palette.isVisible:
        fit(palette)


def _on_startup(args):
    if is_wanted():
        show()


def _on_reload(args):
    palette = _ui().palettes.itemById(PALETTE_ID)
    if palette:
        palette.htmlFileURL = page_url()
        fit(palette)


def _on_button(args):
    args.command.isAutoExecute = True
    set_wanted(True)
    show()


# --- Start and stop --------------------------------------------------------------

def _toolbar():
    bars = _ui().toolbars
    return bars.itemById('QATRight') or bars.itemById('QAT')


def start():
    app, ui = _app(), _ui()
    _clean_up()
    cmd = ui.commandDefinitions.addButtonDefinition(
        CMD_ID, 'QuickTool panel', 'Show the QuickTool panel: tool swap, machine, tool library and fixtures.',
        os.path.join(_HERE, '..', 'resources'))
    listen(cmd.commandCreated, adsk.core.CommandCreatedEventHandler, _on_button, _handlers)
    bar = _toolbar()
    if bar:
        bar.controls.addCommand(cmd)

    listen(app.registerCustomEvent(RELOAD_EVENT_ID), adsk.core.CustomEventHandler, _on_reload, _handlers)
    listen(app.registerCustomEvent(FIT_EVENT_ID), adsk.core.CustomEventHandler, _on_fit, _handlers)
    listen(app.registerCustomEvent(QUICK_EVENT_ID), adsk.core.CustomEventHandler, _on_quick, _handlers)
    listen(ui.workspacePreDeactivate, adsk.core.WorkspaceEventHandler, _on_leaving_workspace, _handlers)
    listen(ui.workspaceActivated, adsk.core.WorkspaceEventHandler, _on_workspace, _handlers)
    listen(app.documentActivated, adsk.core.DocumentEventHandler, _on_document, _handlers)
    listen(app.documentSaved, adsk.core.DocumentEventHandler, _on_document, _handlers)  # its first save gives it an id
    if app.isStartupComplete:
        if is_wanted():
            show()
    else:
        listen(app.startupCompleted, adsk.core.ApplicationEventHandler, _on_startup, _handlers)


def stop():
    # Quitting Fusion may close the panel just before stopping the add-in; that isn't the person closing it.
    if _closed_at is not None and time.monotonic() - _closed_at < QUIT_SECONDS:
        set_wanted(True)
    _clean_up()


def _clean_up():
    global _switching
    app, ui = _app(), _ui()
    palette = ui.palettes.itemById(PALETTE_ID)
    if palette:
        _switching = True  # deleting it isn't the person closing it
        palette.deleteMe()
    _switching = False
    for bar_id in ('QATRight', 'QAT'):
        bar = ui.toolbars.itemById(bar_id)
        control = bar.controls.itemById(CMD_ID) if bar else None
        if control:
            control.deleteMe()
    cmd = ui.commandDefinitions.itemById(CMD_ID)
    if cmd:
        cmd.deleteMe()
    for event_id in (RELOAD_EVENT_ID, FIT_EVENT_ID, QUICK_EVENT_ID):
        try:
            app.unregisterCustomEvent(event_id)
        except Exception:
            pass
    unlisten(_palette_handlers)
    unlisten(_handlers)
