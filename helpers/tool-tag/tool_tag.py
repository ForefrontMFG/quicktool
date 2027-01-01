"""The tag on each rotating tool: a 62 x 29 mm label (DK-11209) on the Brother QL-600.

Reads the tag's fields as JSON on stdin, then
  tool_tag.py png            writes a PNG to stdout, what the app shows first
  tool_tag.py print <usb id> prints it and writes {"ok": ..., "error": ...}

The layout is for a 62 mm roll.
The one addition is EXT, between the RTA # and SO, on tools with an extension.
"""

import contextlib
import io
import json
import sys

from PIL import Image, ImageDraw, ImageFont

PRINTER_MODEL = "QL-700"  # the QL-600 takes the QL-700's raster commands
LABEL_TYPE = "62x29"
W, H = 696, 271  # printable dots at 300 dpi
MARGIN_X = 29
PAD_X = MARGIN_X + 18
RIGHT_X = W - PAD_X
MARGIN_BOTTOM = 10
STRIP_Y = H - round(H * 0.38)
GAP = 6
APART = 26  # between the RTA #, EXT and SO
BLACK, WHITE, GREY = (0, 0, 0), (255, 255, 255), (119, 119, 119)
ARIAL = "/System/Library/Fonts/Supplemental/Arial.ttf"
ARIAL_BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"


def font(points, bold=False):
    return ImageFont.truetype(ARIAL_BOLD if bold else ARIAL, round(points * 300 / 72))


def render(tag):
    img = Image.new("RGB", (W, H), WHITE)
    d = ImageDraw.Draw(img)
    key, value = font(6), font(7, True)

    def size(text, f):
        left, top, right, bottom = d.textbbox((0, 0), text, font=f)
        return right - left, bottom - top

    def fit(text, f, width):
        if size(text, f)[0] <= width:
            return text
        while text and size(text.rstrip() + "…", f)[0] > width:
            text = text[:-1]
        return text.rstrip() + "…"

    # Name, with the sizes beside it, or under it when it's long.
    specs = tag["specs"]
    spec_left = min([RIGHT_X - size(k, key)[0] - size(v, value)[0] for k, v in specs] or [RIGHT_X])
    name_font = font(7.5, True)
    beside = not specs or size(tag["name"], name_font)[0] <= spec_left - PAD_X - 14
    name = fit(tag["name"], name_font, (spec_left if beside and specs else RIGHT_X) - PAD_X)
    d.text((PAD_X, 12), name, font=name_font, fill=BLACK)
    y = 12 + size(name, name_font)[1] + GAP
    spec_y = 12 if beside else y

    number = font(8, True)
    d.text((PAD_X, y), "Tool Number ", font=key, fill=GREY)
    d.text((PAD_X + size("Tool Number ", key)[0], y), tag["toolNumber"], font=number, fill=BLACK)
    y += size(tag["toolNumber"], number)[1] + GAP

    if tag.get("gaugeLength"):
        d.text((PAD_X, y), "GL ", font=key, fill=GREY)
        d.text((PAD_X + size("GL ", key)[0], y), tag["gaugeLength"], font=value, fill=BLACK)
        y += size(tag["gaugeLength"], value)[1] + GAP

    holder_key, holder_value = font(5.5), font(6)
    key_w, key_h = size("Holder ", holder_key)
    # Stops short of the sizes when they reach this far down.
    spec_bottom = spec_y + sum(size(v, value)[1] + GAP for _, v in specs)
    holder_right = spec_left - 14 if specs and spec_bottom > y else RIGHT_X
    holder = fit(tag["holder"], holder_value, holder_right - PAD_X - key_w)
    d.text((PAD_X, y + size(holder, holder_value)[1] - key_h), "Holder ", font=holder_key, fill=GREY)
    d.text((PAD_X + key_w, y), holder, font=holder_value, fill=BLACK)

    for k, v in specs:
        (kw, kh), (vw, vh) = size(k, key), size(v, value)
        d.text((RIGHT_X - kw - vw, spec_y + vh - kh), k, font=key, fill=GREY)
        d.text((RIGHT_X - vw, spec_y), v, font=value, fill=BLACK)
        spec_y += vh + GAP

    # Bottom strip: RTA #, the extension if it has one, stickout.
    d.line([(MARGIN_X, STRIP_Y), (W - MARGIN_X, STRIP_Y)], fill=BLACK, width=2)
    usable = H - STRIP_Y - MARGIN_BOTTOM

    def block(label, label_font, text, text_font, x_of):
        (lw, lh), (tw, th) = size(label, label_font), size(text, text_font)
        top = STRIP_Y + (usable - lh - 4 - th) // 2
        d.text((x_of(lw), top), label, font=label_font, fill=GREY)
        d.text((x_of(tw), top + lh + 4), text, font=text_font, fill=BLACK)

    rta_font = font(20, True)
    block("RTA", font(5.5, True), tag["rta"], rta_font, lambda w: PAD_X)
    small, big = font(5.5), font(11, True)
    extension = tag.get("extension")
    if extension:
        # EXT goes in the middle, or in the middle of what the RTA # and SO leave.
        # Both lengths get smaller together until they're well apart.
        left = PAD_X + size(tag["rta"], rta_font)[0]
        points = 11
        while True:
            big = font(points, True)
            ext_w, so_w = size(extension, big)[0], size(tag["stickout"], big)[0]
            room = RIGHT_X - so_w - left
            if room - ext_w >= 2 * APART or points <= 6:
                break
            points -= 0.5
        ext_x = min((W - ext_w) // 2, RIGHT_X - so_w - APART - ext_w)
        if ext_x < left + APART:
            ext_x = left + (room - ext_w) // 2
        block("EXT", small, extension, big, lambda w: ext_x + (ext_w - w) // 2)
    block("SO", small, tag["stickout"], big, lambda w: RIGHT_X - w)
    return img


def reset(vid, pid):
    """False when the printer isn't there. After another program printed, brother_ql can't claim it without this."""
    import usb.backend.libusb1
    import usb.core

    device = usb.core.find(idVendor=vid, idProduct=pid, backend=usb.backend.libusb1.get_backend())
    if device is None:
        return False
    with contextlib.suppress(Exception):  # it often prints anyway
        device.reset()
    return True


def send(images, printer):
    """Prints the labels, one after the other. The QL-600 doesn't report "done", so "sent" without an error counts."""
    from brother_ql.backends.helpers import send as ql_send
    from brother_ql.conversion import convert
    from brother_ql.raster import BrotherQLRaster

    vid, pid = (int(x, 16) for x in printer[len("usb://"):].split(":"))
    if not reset(vid, pid):
        return {"ok": False, "error": "off"}

    raster = BrotherQLRaster(PRINTER_MODEL)
    convert(raster, images, LABEL_TYPE, rotate="0", threshold=70, dither=False, compress=False, hq=True, cut=True)
    result = ql_send(instructions=raster.data, printer_identifier=printer, backend_identifier="pyusb", blocking=True)
    errors = (result.get("printer_state") or {}).get("errors") or []
    if errors:
        return {"ok": False, "error": ", ".join(errors)}
    ok = bool(result.get("instructions_sent")) and result.get("outcome") in ("printed", "sent")
    return {"ok": ok, "error": None if ok else "unknown"}


def main():
    img = render(json.load(sys.stdin))
    if sys.argv[1] == "png":
        img.save(sys.stdout.buffer, "PNG")
        return
    with contextlib.redirect_stdout(io.StringIO()):
        answer = send([img], sys.argv[2])
    print(json.dumps(answer))


if __name__ == "__main__":
    main()
