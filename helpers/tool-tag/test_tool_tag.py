"""Run with: npm run test:tag"""

import unittest

from tool_tag import APART, H, PAD_X, RIGHT_X, STRIP_Y, W, render


def tag(rta="205", so="75 mm", ext=None, **over):
    return {"rta": rta, "name": '1/4" 3FL Finish', "toolNumber": "5", "gaugeLength": "175 mm", "holder": 'ER32 4"', "stickout": so, "extension": ext, "specs": [["Ø ", "6.35 mm"]], **over}


def gaps(img):
    """Widths of the blank columns in the bottom strip's value line, between its first and last ink."""
    px = img.convert("L").load()
    ink = [any(px[x, y] < 128 for y in range(STRIP_Y + 40, H)) for x in range(PAD_X, RIGHT_X + 1)]
    first, last = ink.index(True), len(ink) - 1 - ink[::-1].index(True)
    runs, n = [], 0
    for filled in ink[first : last + 1]:
        if filled:
            runs.append(n)
            n = 0
        else:
            n += 1
    return sorted(runs, reverse=True)


class TagTest(unittest.TestCase):
    def test_size(self):
        self.assertEqual(render(tag()).size, (W, H))

    def test_extension_never_touches_its_neighbours(self):
        for rta in ("4", "205", "1234"):
            for ext in ("8 mm", "45 mm", "57.75 mm", "101.65 mm", "188.88 mm"):
                for so in ("50.5 mm", "95.25 mm", "121.65 mm", "288.88 mm"):
                    with self.subTest(rta=rta, ext=ext, so=so):
                        self.assertGreaterEqual(gaps(render(tag(rta, so, ext)))[1], APART - 4)

    def test_no_extension_leaves_the_old_tag(self):
        self.assertEqual(render(tag()).tobytes(), render(tag(ext="")).tobytes())

    def test_long_words(self):
        render(tag(name="W" * 60, holder="W" * 60, toolNumber="150 + 153", specs=[["LOC ", "101.605 mm"]] * 4))


if __name__ == "__main__":
    unittest.main()
