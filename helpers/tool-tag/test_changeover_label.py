"""Run with: npm run test:tag"""

import unittest

from changeover_label import BOTTOM, KEY, LARGEST, RIGHT, SMALLEST, STEPS_TOP, heights, pages, render, rows, width
from tool_tag import H, W, font


def label(steps, **over):
    return {"job": "Bracket · Op 1", "checked": "12/19 10:43 AM", "started": True, "steps": steps, **over}


def tools(a, b):
    return [f"T{n}" for n in range(a, b)]


SMALL = [["TAKE OUT", ["T16", "T23"]], ["BUILD", ["T2"]], ["TOUCH OFF", ["T2"]]]
BIG = [["TAKE OUT", tools(150, 180)], ["BUILD", tools(2, 21)], ["TOUCH OFF", tools(2, 21)], ["MEASURE BY HAND", ["T5"]], ["LOAD", tools(100, 130)]]


class ChangeoverLabelTest(unittest.TestCase):
    def test_a_small_job_is_one_label(self):
        images = render(label(SMALL))
        self.assertEqual([i.size for i in images], [(W, H)])

    def test_every_tool_is_there_and_fits(self):
        for steps in (SMALL, BIG):
            for points in (LARGEST, SMALLEST):
                with self.subTest(steps=len(steps), points=points):
                    left, items = rows(steps, points)
                    split = pages(items, points, STEPS_TOP)
                    got = {}
                    line, gap = heights(points)
                    for page in split:
                        y = STEPS_TOP
                        for n, (step, text, first) in enumerate(page):
                            got.setdefault(step, []).extend(text.split())
                            y += line + (gap if first and n else 0)
                            self.assertLessEqual(left + width(text, font(points, True)), RIGHT)
                            self.assertLess(width(step, KEY), left)
                        self.assertLessEqual(y, BOTTOM)
                        self.assertTrue(page[0][2])  # the step's name is on every label it's on
                    self.assertEqual(got, dict(steps))

    def test_an_ordinary_full_job_is_one_label(self):
        # A whole job.
        out = ["T16", "T23", "T25", "T26", "T29", "T37", "T40", "T43", "T44", "T54", "T75"]
        steps = [["TAKE OUT", out], ["BUILD", tools(2, 4)], ["TOUCH OFF", ["T2", "T3", "T62", "T100", "T130", "T161"]], ["LOAD", ["T51", "T53", "T63", "T90", "T179"]], ["ALREADY IN", ["T78", "T89", "T115", "T178"]]]
        self.assertEqual(len(render(label(steps))), 1)

    def test_a_big_job_goes_on_to_more_labels(self):
        self.assertGreater(len(render(label(BIG))), 1)

    def test_a_long_name_and_not_started(self):
        self.assertEqual(len(render(label(SMALL, job="x" * 200, started=False))), 1)
        self.assertNotEqual(render(label(SMALL, started=False))[0].tobytes(), render(label(SMALL))[0].tobytes())


if __name__ == "__main__":
    unittest.main()
