"""QuickTool panel add-in for Autodesk Fusion."""

import importlib
import traceback

import adsk.core

from .qt import doc_depths, doc_read, doc_walls, doc_write, panel


def run(context):
    try:
        # Stop / Run in Scripts and Add-Ins picks up edited files.
        for module in (doc_read, doc_walls, doc_depths, doc_write, panel):
            importlib.reload(module)
        panel.start()
    except Exception:
        adsk.core.Application.get().userInterface.messageBox(
            'The QuickTool panel failed to start:\n' + traceback.format_exc())


def stop(context):
    try:
        panel.stop()
    except Exception:
        adsk.core.Application.get().userInterface.messageBox(
            'The QuickTool panel failed to stop cleanly:\n' + traceback.format_exc())
