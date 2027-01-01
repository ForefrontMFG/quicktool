"""The changeover label: which tools to take out, build, touch off and load.

Same label and printer as the tool tag (tool_tag.py). Reads the label as JSON on stdin, then
  changeover_label.py png            writes a PNG to stdout, several labels below each other
  changeover_label.py print <usb id> prints it and writes {"ok": ..., "error": ...}

The old Tool Swap add-in's label cut off what didn't fit. This one gets smaller,
then goes on to another label, so no tool is ever missing.
"""

import contextlib
import io
import json
import sys

from PIL import Image, ImageDraw

from tool_tag import BLACK, GREY, H, MARGIN_X, W, WHITE, font, send

LEFT, RIGHT = MARGIN_X + 10, W - MARGIN_X - 10
BOTTOM = H - 3  # a row's ink ends above this
TOP = 6
KEY = font(6, True)
HEAD = font(7, True)
JOB = font(6)
LARGEST, SMALLEST = 10, 6.5  # points, for the tool numbers
STEPS_TOP = 71  # under the heading, the job and a line


def width(text, f):
    return f.getlength(text)


def wrap(tools, f, room):
    """The tool numbers in lines that fit."""
    lines, now = [], ""
    for tool in tools:
        more = f"{now}  {tool}" if now else tool
        if now and width(more, f) > room:
            lines.append(now)
            now = tool
        else:
            now = more
    return [*lines, now]


def rows(steps, points):
    """[(step, its numbers, starts a step)]: one row per line of the label."""
    f = font(points, True)
    left = LEFT + max((width(s, KEY) for s, _ in steps), default=0) + 20
    return left, [(s, line, i == 0) for s, tools in steps for i, line in enumerate(wrap(tools, f, RIGHT - left))]


def heights(points):
    line = round(points * 300 / 72 * 1.12)
    return line, 4  # and the gap above a step


def pages(items, points, top):
    """The rows split over labels. A step that goes on keeps its name on the next one."""
    line, gap = heights(points)
    out, now, y = [], [], top
    for step, text, first in items:
        need = line + (gap if first and now else 0)
        if now and y + need > BOTTOM:
            out.append(now)
            now, y, need = [], top, line
        now.append((step, text, first or not now))
        y += need
    return [*out, now]


def render(label):
    top = STEPS_TOP

    def split_at(points):
        left, items = rows(label["steps"], points)
        return left, pages(items, points, top)

    # As few labels as it can, then the largest numbers that keep it to those.
    fewest, points = len(split_at(SMALLEST)[1]), LARGEST
    while len(split_at(points)[1]) > fewest:
        points -= 0.5
    left, split = split_at(points)

    line, gap = heights(points)
    number = font(points, True)
    images = []
    for i, page in enumerate(split):
        img = Image.new("RGB", (W, H), WHITE)
        d = ImageDraw.Draw(img)
        head = "TOOL CHANGEOVER" + (f"  {i + 1} of {len(split)}" if len(split) > 1 else "")
        d.text((LEFT, TOP), head, font=HEAD, fill=BLACK)
        if not label["started"]:
            d.text((RIGHT, TOP), "NOT STARTED", font=HEAD, fill=BLACK, anchor="ra")
        checked = label["checked"]
        d.text((RIGHT, TOP + 31), checked, font=JOB, fill=BLACK, anchor="ra")
        job, room = label["job"], RIGHT - LEFT - width(checked, JOB) - 24
        if width(job, JOB) > room:
            while job and width(job.rstrip() + "…", JOB) > room:
                job = job[:-1]
            job = job.rstrip() + "…"
        d.text((LEFT, TOP + 31), job, font=JOB, fill=BLACK)
        d.line([(MARGIN_X, top - 4), (W - MARGIN_X, top - 4)], fill=BLACK, width=2)
        y = top
        for n, (step, text, first) in enumerate(page):
            if first and n:
                y += gap
            middle = y + line // 2
            if first:
                d.text((LEFT, middle), step, font=KEY, fill=GREY, anchor="lm")
            d.text((left, middle), text, font=number, fill=BLACK, anchor="lm")
            y += line
        images.append(img)
    return images


def main():
    images = render(json.load(sys.stdin))
    if sys.argv[1] == "png":
        sheet = Image.new("RGB", (W, (H + 12) * len(images) - 12), GREY)
        for i, img in enumerate(images):
            sheet.paste(img, (0, i * (H + 12)))
        sheet.save(sys.stdout.buffer, "PNG")
        return
    with contextlib.redirect_stdout(io.StringIO()):
        answer = send(images, sys.argv[2])
    print(json.dumps(answer))


if __name__ == "__main__":
    main()
