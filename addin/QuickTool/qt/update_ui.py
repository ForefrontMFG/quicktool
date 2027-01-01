"""Check for Updates in Fusion: what's new, installing it with one click, and what changed once it
runs. The work is in updates.py."""

import importlib.util
import os
import sys
import threading
import traceback

import adsk.core

from . import panel, updates

CMD_ID = panel.UPDATE_CMD_ID
NEWS_EVENT_ID = 'QuickTool_News'
TITLE = 'QuickTool Updates'
# Utilities > Add-Ins, in Design and in Manufacture.
TOOLBAR_PANELS = ('SolidScriptsAddinsPanel', 'CAMScriptsAddinsPanel')
FOLDER = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKUPS = os.path.join(os.path.expanduser('~'), '.quicktool-old-versions')
BY_HAND = 'To install it by hand, download the zip from\n' + updates.PAGE

_handlers = []


def _ui():
    return adsk.core.Application.get().userInterface


def bullets(lines):
    return '\n'.join('• ' + n for n in lines)


# --- The button -----------------------------------------------------------------

def check():
    ui, current = _ui(), updates.version_of(FOLDER)
    have = 'You have QuickTool {}.'.format(current)
    try:
        found = updates.look()
    except updates.UpdateError as ex:
        ui.messageBox('{} {}'.format(have, ex), TITLE)
        return
    if not found:
        ui.messageBox(have + ' No releases were found on GitHub.', TITLE)
        return
    new = found[0].version
    if updates.number(new) <= updates.number(current):
        ui.messageBox('{} {}'.format(have, 'That\'s the newest version.' if new == current else 'The newest release is {}.'.format(new)), TITLE)
        return
    text = 'QuickTool {} is out. You have {}.'.format(new, current)
    lines = updates.whats_new(found, current, new)
    if lines:
        text += '\n\nWhat changed:\n' + bullets(lines)
    why = updates.refusal(FOLDER, current, found)
    if why:
        ui.messageBox('{}\n\n{}'.format(text, why), TITLE)
        return
    text += ('\n\nInstall it now? QuickTool restarts itself. Your settings aren\'t touched, and the version you have is '
             'saved in\n' + BACKUPS)
    if panel.app_is_up():
        text += '\n\nThis updates the add-in only. Update the full app too: see "Get the newest version" in CONTRIBUTING.md.'
    if ui.messageBox(text, TITLE, adsk.core.MessageBoxButtonTypes.YesNoButtonType) != adsk.core.DialogResults.DialogYes:
        return
    try:
        updates.update(FOLDER, current, found, BACKUPS)
    except updates.UpdateError as ex:
        ui.messageBox('QuickTool {} wasn\'t installed.\n\n{}\n\n{}'.format(new, ex, BY_HAND), TITLE)
        return
    restart()


def restart():
    """Stop and run the add-in, by the copy of quicktool_restart.py that was just installed."""
    name = 'quicktool_restart'
    spec = importlib.util.spec_from_file_location(name, os.path.join(FOLDER, name + '.py'))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # it has to outlive the add-in it stops
    spec.loader.exec_module(module)
    module.ask()


# --- What changed, the first time a new version runs ------------------------------

def news(old, new, look=updates.look):
    """What to say when version `new` runs for the first time after `old`. None: nothing."""
    a, b = updates.number(old), updates.number(new)
    if a is None or b is None or b <= a:
        return None
    text = 'QuickTool {} is running now.'.format(new)
    try:
        lines = updates.whats_new(look(), old, new)
    except updates.UpdateError:
        lines = []
    return text + ('\n\nWhat changed since {}:\n{}'.format(old, bullets(lines)) if lines else '')


def _look_for_news(*_):
    old, new = panel.settings().get('version'), updates.version_of(FOLDER)
    if old == new:
        return
    panel.save_settings(version=new)  # said once, also when GitHub can't be reached
    if old:
        threading.Thread(target=_news_worker, args=(old, new), daemon=True).start()


def _news_worker(old, new):
    # Not on Fusion's thread: only fireCustomEvent may be used here.
    text = news(old, new)
    if text:
        adsk.core.Application.get().fireCustomEvent(NEWS_EVENT_ID, text)


def _on_news(args):
    _ui().messageBox(args.additionalInfo, TITLE)


# --- Start and stop ---------------------------------------------------------------

def _on_command(args):
    def execute(_):
        try:
            check()
        except Exception:
            _ui().messageBox('The check for updates failed:\n' + traceback.format_exc(), TITLE)
    args.command.isAutoExecute = True
    panel.listen(args.command.execute, adsk.core.CommandEventHandler, execute, _handlers)


def start():
    app, ui = adsk.core.Application.get(), _ui()
    stop()
    cmd = ui.commandDefinitions.addButtonDefinition(
        CMD_ID, 'QuickTool: Check for Updates', 'See if there\'s a newer QuickTool and what changed in it, and install it.', '')
    panel.listen(cmd.commandCreated, adsk.core.CommandCreatedEventHandler, _on_command, _handlers)
    for panel_id in TOOLBAR_PANELS:
        toolbar_panel = ui.allToolbarPanels.itemById(panel_id)
        if toolbar_panel:
            toolbar_panel.controls.addCommand(cmd)
    panel.listen(app.registerCustomEvent(NEWS_EVENT_ID), adsk.core.CustomEventHandler, _on_news, _handlers)
    if app.isStartupComplete:
        _look_for_news()
    else:
        panel.listen(app.startupCompleted, adsk.core.ApplicationEventHandler, _look_for_news, _handlers)


def stop():
    app, ui = adsk.core.Application.get(), _ui()
    for panel_id in TOOLBAR_PANELS:
        toolbar_panel = ui.allToolbarPanels.itemById(panel_id)
        control = toolbar_panel.controls.itemById(CMD_ID) if toolbar_panel else None
        if control:
            control.deleteMe()
    cmd = ui.commandDefinitions.itemById(CMD_ID)
    if cmd:
        cmd.deleteMe()
    try:
        app.unregisterCustomEvent(NEWS_EVENT_ID)
    except Exception:
        pass
    panel.unlisten(_handlers)
