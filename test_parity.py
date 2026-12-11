"""Tests for Magik Duration.

    python -m unittest discover -s tests -v

The parity test needs `node` (skipped without it).
"""

import importlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import duration_helpers as dh  # noqa: E402


def _load_node_module():
    """magik_duration.py uses relative imports; load the folder as a package
    (its real name may contain hyphens, so it cannot be imported by name)."""
    pkg = types.ModuleType("magik_duration_pkg")
    pkg.__path__ = [ROOT]
    sys.modules["magik_duration_pkg"] = pkg
    return importlib.import_module("magik_duration_pkg.magik_duration")


def _cases():
    """Every recipe x awkward seconds, plus seeded fuzz. No booleans: Python
    float(True) is 1.0 but JS parseFloat(true) is NaN, and widgets never send
    booleans."""
    recipes = [
        (24, 17, 5, 5), (16, 4, 1, 1), (24, 4, 1, 1), (24, 8, 1, 1), (24, 1, 0, 1),
    ]
    cases = []
    for fps, step, plus, mn in recipes:
        for i in range(0, 4001):          # 0 .. 100 s in quarter seconds
            cases.append([i / 40, fps, step, plus, mn])
    # exact .5 products hit banker's rounding: 2.5 -> 2, 3.5 -> 4
    for sec in (0.5, 1.5, 2.5, 3.5, 4.5, 10.5):
        for fps in (1, 1.0):
            cases.append([sec, fps, 17, 5, 5])
    rng = random.Random(1234)
    fps_pool = [0, 0.5, 1, 8, 12, 16, 24, 25, 29.97, 30, 60, 1000, 5000]
    step_pool = [0, 1, 2, 4, 8, 17, 23, 100000, 999999]
    plus_pool = [0, 1, 5, 16, 22, 40, 100000, 999999]   # includes plus >= step
    min_pool = [0, 1, 5, 100, 1000000, 9999999]
    sec_pool = [-5, -0.01, 0, 0.01, 1e5, 1e30, "5", "2.5", " 7 ", "1e2", "abc", "",
                "inf", "Infinity", "nan", None]
    for _ in range(6000):
        sec = rng.choice(sec_pool) if rng.random() < 0.15 else round(rng.uniform(0, 300), rng.choice([0, 1, 2, 4]))
        cases.append([sec, rng.choice(fps_pool), rng.choice(step_pool),
                      rng.choice(plus_pool), rng.choice(min_pool)])
    return cases


class Parity(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_js_mirror_matches_python(self):
        cases = _cases()
        tmp = tempfile.mkdtemp()
        try:
            # the maths lives inside js/magik_duration.js between two markers;
            # extract it into an .mjs so Node treats it as ESM on any version
            with open(os.path.join(ROOT, "js", "magik_duration.js"), encoding="utf-8") as fh:
                text = fh.read()
            block = re.search(r"// ── frame maths[^\n]*\n(.*?)// ── end frame maths", text, re.S)
            self.assertIsNotNone(block, "frame maths markers not found in js/magik_duration.js")
            with open(os.path.join(tmp, "duration_math.mjs"), "w", encoding="utf-8") as fh:
                fh.write(block[1] + "\nexport { framesFromSeconds };\n")
            shutil.copy(os.path.join(HERE, "js_frames.mjs"), os.path.join(tmp, "js_frames.mjs"))
            out = subprocess.run(
                ["node", os.path.join(tmp, "js_frames.mjs")],
                input=json.dumps(cases), capture_output=True, text=True, timeout=120,
            )
            self.assertEqual(out.returncode, 0, out.stderr)
            js = json.loads(out.stdout)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual(len(js), len(cases))
        bad = []
        for case, got in zip(cases, js):
            want = dh.frames_from_seconds(*case)
            if want != got:
                bad.append((case, want, got))
        self.assertFalse(bad, f"{len(bad)} mismatches, first 5: {bad[:5]}")


class Frontend(unittest.TestCase):
    """Guards for the two ways the canvas face silently disappeared."""

    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT, "js", "magik_duration.js"), encoding="utf-8") as fh:
            cls.text = fh.read()

    def test_extension_is_self_contained(self):
        # a relative import of a missing sibling file stops the whole extension
        # from loading, leaving only the plain Python widgets
        # (ComfyUI's own "../../scripts/app.js" is always there; only "./x" is a sibling)
        rel = re.findall(r"^\s*import\b[^\n]*from\s+[\"']\./", self.text, re.M)
        self.assertEqual(rel, [], "magik_duration.js must not import sibling files")

    def test_dom_widgets_keep_the_resize_corners_free(self):
        # The frontend gives each node corner a 15px resize zone
        # (LGraphNode.resizeHandleSize) and a DOM widget's wrapper covers its
        # whole box. The chips row runs to the very bottom of the node, so its
        # margin (which insets the box on all four sides) must be at least that.
        # (assertTrue, not assertIn: assertIn would dump the whole file on failure)
        for needle, why in (
            ("margin: CORNER,", "the chips row must use the corner-sized margin"),
            ("margin: EDGE,", "the readout row must use the edge-sized margin"),
            # a row's content height is (row height - 2 x margin), so the
            # declared row heights must add the margins back
            ("CHIPS_MIN_H + 2 * CORNER", "chips row height must add its margins back"),
            ("PREVIEW_H + 2 * EDGE", "readout row height must add its margins back"),
        ):
            self.assertTrue(needle in self.text, f"{needle!r} missing: {why}")
        fallback = re.search(r"resizeHandleSize \?\? (\d+)", self.text)
        self.assertIsNotNone(fallback, "CORNER must read the frontend's grab-zone size")
        self.assertGreaterEqual(int(fallback[1]), 15)


class Gear(unittest.TestCase):
    """The settings gear must not live in a row that a pick mode hides."""

    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT, "js", "magik_duration.js"), encoding="utf-8") as fh:
            cls.text = fh.read()

    def _body(self, name):
        m = re.search(r"function " + name + r"\(node\) \{(.*?)\n\}\n", self.text, re.S)
        self.assertIsNotNone(m, f"{name} not found")
        return m[1]

    def test_gear_is_in_the_readout_row_which_is_always_shown(self):
        # The chips row is hidden in Slider and Type-it mode (hideAdvanced); a gear
        # inside it left no way back to the settings panel in those modes.
        self.assertIn("makeGear(node)", self._body("addPreviewWidget"))
        self.assertNotIn("magik-gear", self._body("addChipsWidget"))
        self.assertNotIn("makeGear", self._body("addChipsWidget"))
        self.assertNotIn("magik-gear", self._body("addSliderWidget"))
        # and the readout row must never be in hideAdvanced's visibility map
        visible = re.search(r"const visible = \{(.*?)\};", self._body("hideAdvanced"), re.S)[1]
        self.assertNotIn("magik_duration_preview", visible)


class Panel(unittest.TestCase):
    """Source guards for panel behaviour jsdom cannot observe (no layout engine)."""

    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT, "js", "magik_duration.js"), encoding="utf-8") as fh:
            cls.text = fh.read()

    def test_rebuild_keeps_the_scroll_of_the_element_that_scrolls(self):
        # .magik-dur-panel has overflow:auto and max-height; the .magik-dur-bd
        # inside it does not scroll, so body.scrollTop is always 0 and every
        # rebuild would throw the user back to the top of a tall panel.
        self.assertTrue("const scroll = panel.scrollTop" in self.text, "rebuild must save panel.scrollTop")
        self.assertTrue("panel.scrollTop = scroll" in self.text, "rebuild must restore panel.scrollTop")
        self.assertFalse("body.scrollTop" in self.text, "body is not the scrolling element")


class License(unittest.TestCase):
    def test_license_exists_and_carries_both_notices(self):
        # MIT requires the copyright and permission notices to travel with the code,
        # and the README promises "see LICENSE"; this pack derives from pixaroma's.
        path = os.path.join(ROOT, "LICENSE")
        self.assertTrue(os.path.exists(path), "the README points to LICENSE: it must exist")
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        for needle, why in (
            ("MIT License", "must be the MIT license"),
            ("Permission is hereby granted", "must include the permission notice"),
            ("Copyright (c) 2026 IA-gyz", "must carry this pack's copyright notice"),
            ("Copyright (c) 2026 pixaroma", "must carry pixaroma's copyright notice"),
        ):
            self.assertTrue(needle in text, f"{needle!r} missing: {why}")


class Snapping(unittest.TestCase):
    def test_result_is_on_the_grid_and_never_below_plus(self):
        for step in (2, 4, 8, 17, 23):
            for plus in (0, 1, 5, 16, 22, 40):
                for raw in range(0, 200):
                    out = dh.snap_frames(raw, step, plus)
                    self.assertGreaterEqual(out, plus, (raw, step, plus))
                    self.assertGreaterEqual(out, raw, (raw, step, plus))
                    self.assertEqual((out - plus) % step, 0, (raw, step, plus))

    def test_minimax_example_from_the_readme(self):
        self.assertEqual(dh.frames_from_seconds(5, 24, 17, 5, 5), 124)


class Node(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.node = _load_node_module()

    def test_js_recipe_table_matches_python(self):
        with open(os.path.join(ROOT, "js", "magik_duration.js"), encoding="utf-8") as fh:
            text = fh.read()
        block = re.search(r"const RECIPES = \{(.*?)\n\};", text, re.S)
        self.assertIsNotNone(block, "RECIPES table not found in js/magik_duration.js")
        row = re.compile(
            r'"([^"]+)":\s*\{\s*fps:\s*([\d.]+),\s*step:\s*(\d+),\s*plus:\s*(\d+),\s*min_frames:\s*(\d+)\s*\}')
        js = {m[1]: {"fps": float(m[2]), "step": int(m[3]), "plus": int(m[4]), "min_frames": int(m[5])}
              for m in row.finditer(block[1])}
        py = {k: v for k, v in self.node.RECIPES.items() if v}   # Custom/Manual have no numbers
        self.assertEqual(js, py)

    def test_recipe_is_checked_by_the_node_not_by_the_combo_list(self):
        # ComfyUI skips its built-in checks, including "Value not in list", for
        # every input named in VALIDATE_INPUTS's arguments (execution.py,
        # validate_inputs). Without this, a workflow saved with a recipe that
        # was later renamed or removed is rejected before run() ever sees it,
        # although the numbers on the node are all that run.
        import inspect
        cls = self.node.MagikDuration
        self.assertTrue(hasattr(cls, "VALIDATE_INPUTS"), "MagikDuration needs VALIDATE_INPUTS")
        self.assertIn("recipe", inspect.getfullargspec(cls.VALIDATE_INPUTS).args)
        for name in ("MiniMax H3", "Manual", "Custom formula", "Wan 3.0 (removed recipe)", ""):
            self.assertIs(cls.VALIDATE_INPUTS(name), True, name)
        # anything that is not text is still an error (a str is ComfyUI's message)
        for bad in (5, None, 1.5, ["Manual"]):
            self.assertIsInstance(cls.VALIDATE_INPUTS(bad), str, repr(bad))

    def test_unknown_recipe_runs_on_the_numbers_on_the_node(self):
        run = self.node.MagikDuration().run
        # a removed recipe is only a label: same result as Manual with the same numbers
        self.assertEqual(run("Wan 3.0 (removed recipe)", 5.0, 16.0, 4, 1, 1, ""),
                         run("Manual", 5.0, 16.0, 4, 1, 1, ""))
        self.assertEqual(run("Wan 3.0 (removed recipe)", 5.0, 24.0, 17, 5, 5, ""), (124, 124 / 24))

    def test_readme_table_matches_recipes(self):
        path = os.path.join(ROOT, "README.md")
        if not os.path.exists(path):
            self.skipTest("README.md not found")
        seen = {}
        with open(path, encoding="utf-8") as fh:
            lines = fh.readlines()
        for line in lines:
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) != 3 or not line.lstrip().startswith("|"):
                continue
            name, pattern, fps = cells
            m = re.fullmatch(r"(\d+)n \+ (\d+)", pattern)
            if m:
                seen[name] = (int(m[1]), int(m[2]), float(fps))
            elif pattern == "no snap":
                seen[name] = (1, 0, float(fps))
        self.assertTrue(seen, "no recipe table found in README.md")
        for name, (step, plus, fps) in seen.items():
            r = self.node.RECIPES.get(name)
            self.assertIsNotNone(r, f"README lists {name!r} but RECIPES has no such recipe")
            self.assertEqual((r["step"], r["plus"], r["fps"]), (step, plus, fps), name)
        for name, r in self.node.RECIPES.items():
            if r:
                self.assertIn(name, seen, f"{name!r} is in RECIPES but not in the README table")


if __name__ == "__main__":
    unittest.main()
