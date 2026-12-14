// Test runner for the browser's frame maths (used by tests/test_parity.py):
//
//     node tests/js_frames.mjs < cases.json
//
// The parity test extracts the marked frame-maths block from
// js/magik_duration.js into duration_math.mjs next to this file, copies this
// runner beside it, and feeds it a JSON array of cases
// ([seconds, fps, step, plus, minFrames], ...). It prints one JSON array of
// frame counts, in the same order, for comparison with duration_helpers.py.

import { framesFromSeconds } from "./duration_math.mjs";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const cases = JSON.parse(input);
  const out = cases.map(([seconds, fps, step, plus, minFrames]) =>
    framesFromSeconds(seconds, fps, step, plus, minFrames));
  process.stdout.write(JSON.stringify(out));
});