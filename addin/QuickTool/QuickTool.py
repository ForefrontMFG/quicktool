"""QuickTool panel add-in for Autodesk Fusion."""

import importlib
import sys
import traceback

import adsk.core

_parts = None


def _load():
    """The add-in's modules, read from disk again: Fusion keeps the old ones when it's stopped and run."""
    ours = __name__ + '.qt'  # Fusion leaves __package__ empty
    for name in [m for m in sys.modules if m == ours or m.startswith(ours + '.')]:
        del sys.modules[name]
    return [importlib.import_module(ours + '.' + name) for name in ('panel', 'update_ui')]


def run(context):
    global _parts
    try:
        _parts = _load()
        for part in _parts:
            part.start()
    except Exception:
        adsk.core.Application.get().userInterface.messageBox(
            'The QuickTool panel failed to start:\n' + traceback.format_exc())


def stop(context):
    for part in reversed(_parts or []):
        try:
            part.stop()
        except Exception:
            adsk.core.Application.get().userInterface.messageBox(
                'The QuickTool panel failed to stop cleanly:\n' + traceback.format_exc())
