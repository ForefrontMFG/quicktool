"""Stops and runs QuickTool after an update. Kept outside qt/ on purpose: stopping the add-in takes
everything under qt/ down, and this has to outlive that to start it again. Works like QuickStack's."""

import os
import time
import traceback

import adsk
import adsk.core

EVENT_ID = 'QuickTool_Restart'
HERE = os.path.dirname(os.path.abspath(__file__))
BY_HAND = 'Use Utilities > Scripts and Add-Ins to run QuickTool.'
_kept = []  # the event and its handler, in use while QuickTool is stopped


def _addin(app):
    """QuickTool in Fusion's list of add-ins: the copy in this folder."""
    def same(p):
        return os.path.normcase(os.path.realpath(p))
    return next((s for s in app.scripts.itemsByName('QuickTool') if s.isAddIn and same(s.folder) == same(HERE)), None)


def restart(wait=3.0):
    """None when QuickTool was started again, else what to tell the person."""
    addin = _addin(adsk.core.Application.get())
    if addin is None:
        return 'The new version is installed, but Fusion doesn\'t list this copy of QuickTool. ' + BY_HAND
    addin.stop()
    end = time.time() + wait
    while addin.isRunning and time.time() < end:  # run() does nothing while it's still on
        adsk.doEvents()
    if addin.isRunning:
        return 'The new version is installed, but the old one didn\'t stop. Stop it first. ' + BY_HAND
    if not addin.run(False):
        return 'The new version is installed, but it didn\'t start. ' + BY_HAND
    return None


class _Restart(adsk.core.CustomEventHandler):
    def notify(self, args):
        try:
            problem = restart()
        except Exception:
            problem = 'The restart failed. {}\n\n{}'.format(BY_HAND, traceback.format_exc())
        if problem:
            adsk.core.Application.get().userInterface.messageBox(problem, 'QuickTool Updates')


def ask():
    """Restart once Fusion is idle: the button's own command has to be over first."""
    app = adsk.core.Application.get()
    try:
        app.unregisterCustomEvent(EVENT_ID)
    except Exception:
        pass
    event, handler = app.registerCustomEvent(EVENT_ID), _Restart()
    event.add(handler)
    _kept.append((event, handler))
    app.fireCustomEvent(EVENT_ID, '')
