# Magik Duration

**One node: pick how long your video should be, get the frame count your model actually accepts.**

Part of the [Magik](https://github.com/IA-gyz) ComfyUI node collection.

Ported from Pixaroma's excellent Duration node
([ComfyUI-Pixaroma](https://github.com/pixaroma/ComfyUI-Pixaroma), MIT License),
rewritten self-contained for the Magik collection. Thanks to pixaroma for
open-sourcing it under MIT.

## What it does

Video models are fussy about length. Most will not accept just any frame
count: they want it to land on a particular pattern.

| Model        | Pattern    | fps |
| ------------ | ---------- | --- |
| MiniMax H3   | 17n + 5    | 24  |
| Wan 2.x      | 4n + 1     | 16  |
| Hunyuan      | 4n + 1     | 24  |
| LTX          | 8n + 1     | 24  |
| Plain frames | no snap    | 24  |

Pick a recipe and the node handles the pattern: **5 seconds at 24 fps becomes
124 frames** for MiniMax H3, which is really 5.17 s.

The maths is three steps: `frames = round(seconds x fps)`, raised to the
model's minimum, then snapped **up** to the next `step x n + plus` (never down,
and never below `plus`). A clip a few frames long is always safer than one the
sampler refuses.

## Outputs

- **frames** (INT): the frame count, snapped up to the model's pattern. Wire it
  into your video node's length input.
- **seconds** (FLOAT): the TRUE length (frames / fps). Snapping changes it a
  little, so anything timed against the video (audio, captions) needs this
  figure, not the number you picked.

## Modes

- **Recipe**: picking a recipe in the gear's settings panel copies its
  fps / step / plus / min-frames onto the node, so a saved workflow never
  changes retroactively if a recipe is updated later. It is a starting point,
  not a live link: edit one of the numbers by hand and the node switches to
  Manual. The same works without a browser: an API prompt that sets only
  `recipe` gets that recipe's numbers (the node sees the numeric widgets are
  still at their defaults); any number set explicitly always wins. The recipe
  is only a label: a workflow saved with a recipe name this version no longer
  lists still queues and runs on the numbers on the node (the node tells ComfyUI
  to skip its "value not in list" check for `recipe`); editing a number then
  switches it to Manual, like for any recipe.
- **Manual**: edit the numbers yourself for a model that is not listed.
- **Custom formula**: write your own expression, e.g. `(a * fps / 4 + 1) * 4
  + 1`. Uses the same safe evaluator (simpleeval) and function allow-list as
  ComfyUI's Math Expression node; the variables are `a`, `seconds` and `fps`.
  The result is rounded to a whole number (0 to 1,000,000) and is **not**
  snapped to any pattern: the formula is in charge. A formula that is empty,
  longer than 500 characters or fails to evaluate falls back to the numbers on
  the node instead of failing the run.

## On the canvas (js/magik_duration.js)

- Quick duration chips in the style of Pixaroma's Duration node (default
  3/5/10 s), laid out as a grid of near-square buttons that fills the bottom of
  the node. Each button is ringed with a pale-blue outline (a CSS
  `outline`, which takes up no space, so the grid layout and the row heights
  are untouched). Each label grows to the largest size that still fits inside
  its own button, and is re-fitted whenever you resize the node.
- Click the gear at the right end of the readout line (it is there in every
  pick mode, so Slider and Type it can always get back to the panel) or
  double-click the chips row to open the floating
  **Duration settings** panel (draggable by its header): **How you pick**
  (Buttons = one button per allowed length, lit only when the current length
  matches one of them; Slider = a range from 0 up to the longest allowed length
  and never less than 10 s, so it is not limited to the allowed lengths; Type it
  = the seconds field, any length), **Allowed durations** (comma-separated seconds; sorted,
  de-duplicated, up to 12), **Convert to frames** (recipe pills, plus editable
  FPS / STEP / PLUS / LEAST fields — or a formula box in Custom formula mode),
  **What it will send** (a live per-length "3 s → 73 frames (really 3.04 s)"
  list), and **Button colour** (picking a colour pins it to this node; "Use
  default colour" lets the node follow the default again; two buttons save it
  as the default for new nodes or for every Magik node, and light up briefly to
  confirm). Switching the pick mode or editing the allowed lengths only moves
  the current length when it no longer fits (Buttons: inside the shortest to
  longest button; Slider: inside the slider's range); Type it never touches it.
  Closing the panel commits a typed list exactly like Enter does, and opening
  and closing it without editing changes nothing. Everything the panel edits is written
  to the real widgets / node properties, so saved workflows and API runs see
  exactly what the panel shows. Numbers typed into FPS / STEP / PLUS / LEAST
  are clamped to the widget's own limits and the field shows what was applied;
  text that is not a number is ignored and the field goes back to its old value
  (with a red border). The panel follows the node while it is open: if the
  numbers or the recipe change from outside (the canvas widgets in Manual mode,
  a loaded workflow), the fields, recipe pills and list update, except for a
  field you are typing in. A rebuild keeps the scroll position and keeps the
  panel inside the window. Only the left mouse button drags the header.
- A live preview line: "5 s -> 124 frames (really 5.17 s)", with the true length
  dimmed when snapping changed it. In Custom formula mode it reads "frames set
  by formula": only Python evaluates a formula, so the browser shows no count
  that could disagree with the run. The `seconds` output still carries the true
  length.
- The recipe widget is always hidden on the canvas (the gear panel replaces
  it); seconds is hidden except in Type-it mode; the chips and slider rows swap
  with the pick mode. fps / step / plus / min-frames / formula only appear
  for Manual or Custom formula, where they must be editable. Hidden widgets
  still save their values with the workflow.
- The frontend sizes the rows: the readout is a fixed 16px and the chips row
  takes all the remaining height, so nothing in the extension measures or
  guesses layout. Both rows keep a margin at least as large as the frontend's
  resize grab zones (read from `LGraphNode.resizeHandleSize`, 15px), so the
  bottom corners and the sides stay grabbable.

The Python side reads the widget values directly, so the numbers on the node
are always what runs; the browser extras are a convenience layer on top of them.

## Install

Clone into `ComfyUI/custom_nodes` and restart:

```
git clone https://github.com/IA-gyz/comfyui-magik-duration.git
```

No dependencies. simpleeval is used (like ComfyUI core) when a custom formula
is set; without it, Custom formula mode falls back to the numbers on the node.

## Troubleshooting

**Only the plain widgets show, no chips, gear or readout line.** The extension
did not load. Restart ComfyUI, hard-refresh the page (Ctrl+Shift+R; browsers
cache extension scripts), and check the browser console: a failed load names the
file. The extension is one self-contained file (`js/magik_duration.js`), so a
missing second file cannot cause this; a stale cached copy can.

## Tests

```
python -m unittest discover -s tests -v
```

- The browser's frame maths (the marked block in `js/magik_duration.js`) is
  compared with Python over thousands of inputs, including banker's rounding and out-of-range values
  (needs `node`; skipped without it).
- Snapping is checked to always land on the `step x n + plus` grid, never below
  `plus`.
- The recipe table in this README and the one in `js/magik_duration.js` are
  checked against the recipes in `magik_duration.py`, so the three cannot drift.
- `recipe` is accepted whatever its text (`VALIDATE_INPUTS` names it, which is
  how ComfyUI knows to skip its list check), and an unknown name runs exactly
  like Manual.
- `LICENSE` exists and carries both copyright notices (this pack's and
  pixaroma's), because MIT requires them to travel with the code.
- The extension must stay a single file with no sibling imports, and both rows
  must keep margins that leave the node's resize corners free.
- Optional, not part of `unittest discover` because it needs jsdom:
  `npm install jsdom && node tests/panel_probe.mjs` opens the settings panel
  against a fake node and checks that editing a field keeps focus and does not
  rebuild the panel, that `seconds` changed while the panel is open is not
  overwritten, that typed numbers are clamped, how pick mode and the allowed
  lengths move the current length, that the panel follows outside changes, the
  colour pin / reset, header dragging, a recipe name that no longer exists, and
  that no handler throws. jsdom has no layout engine, so real
  sizes and scrolling are not covered; a source check in the unit tests guards
  the scroll position instead.

## Files

| File | Role |
| ---- | ---- |
| `magik_duration.py` | The node and the recipes. |
| `duration_helpers.py` | The frame maths and the formula evaluator (pure, no ComfyUI). |
| `js/magik_duration.js` | Chips, gear panel and live preview (one self-contained file). |
| `tests/` | The checks above. |

## License

MIT. Derived in part from ComfyUI-Pixaroma (Copyright (c) 2026 pixaroma), also
MIT: see LICENSE.
