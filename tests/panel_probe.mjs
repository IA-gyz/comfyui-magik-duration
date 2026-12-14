// Optional dev check for the settings panel (not part of `unittest discover`,
// because it needs jsdom):
//
//     npm install jsdom
//     node tests/panel_probe.mjs
//
// It loads js/magik_duration.js into jsdom against a fake node, opens the gear
// panel and checks the behaviour that has bitten before: focus surviving an
// edit, a stale `seconds` being written back, and unvalidated numbers. jsdom has
// no layout engine, so sizes, scrolling and positions are NOT covered here.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "magik-panel-"));
fs.mkdirSync(path.join(tmp, "scripts"));
fs.mkdirSync(path.join(tmp, "ext", "js"), { recursive: true });
fs.writeFileSync(path.join(tmp, "package.json"), '{"type":"module"}');
fs.writeFileSync(path.join(tmp, "scripts", "app.js"),
  "export const app = { graph: { setDirtyCanvas() {} }, canvas: {}, registerExtension(e) { globalThis.__ext = e; } };");
fs.copyFileSync(path.join(here, "..", "js", "magik_duration.js"), path.join(tmp, "ext", "js", "magik_duration.js"));

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://localhost/" });
const uncaught = [];
dom.window.addEventListener("error", (e) => uncaught.push(e.message || String(e.error)));
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  // jsdom rejects Node's own AbortSignal in addEventListener({ signal }); a
  // browser has a single AbortController, so give the extension jsdom's
  AbortController: dom.window.AbortController,
});
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
await import(pathToFileURL(path.join(tmp, "ext", "js", "magik_duration.js")).href);
const nodeType = { prototype: {} };
globalThis.__ext.beforeRegisterNodeDef(nodeType, { name: "MagikDuration" });

// ── fake node, shaped like the real one (limits come from the widgets' options) ──
function makeNode() {
  const node = {
    id: 1, size: [300, 260], pos: [0, 0], properties: {}, widgets: [],
    addDOMWidget(name, type, element, options) { const w = { name, type, element, options }; this.widgets.push(w); return w; },
    computeSize() { return [250, 120]; }, setSize(s) { this.size = s; }, setDirtyCanvas() {},
  };
  const add = (name, type, value, options = {}) => node.widgets.push({ name, type, value, callback() {}, options });
  add("recipe", "combo", "MiniMax H3", { values: ["MiniMax H3", "Wan 2.x", "Hunyuan", "LTX", "Plain frames", "Custom formula", "Manual"] });
  add("seconds", "number", 5, { min: 0, max: 100000 });
  add("fps", "number", 24, { min: 0, max: 1000 });
  add("step", "number", 17, { min: 0, max: 100000 });
  add("plus", "number", 5, { min: 0, max: 100000 });
  add("min_frames", "number", 5, { min: 0, max: 1000000 });
  add("formula", "customtext", "");
  nodeType.prototype.onNodeCreated.call(node);
  return node;
}
const W = (n, name) => n.widgets.find((w) => w.name === name);
const esc = () => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
const setSec = (n, v) => { W(n, "seconds").value = v; W(n, "seconds").callback(v); };
const gearIn = (w) => w.element?.querySelector?.(".magik-gear");
const anyGear = (n) => n.widgets.map(gearIn).find(Boolean);
const visibleGear = (n) => n.widgets.filter((w) => !w.hidden).map(gearIn).find(Boolean);
const open = (n) => { esc(); anyGear(n).click(); };
const pill = (t) => [...document.querySelectorAll(".magik-dur-pill")].find((p) => p.textContent === t);
const fieldEl = (l) => [...document.querySelectorAll(".magik-dur-fld")].find((f) => f.querySelector("span").textContent === l).querySelector("input");
const allowedEl = () => document.querySelector(".magik-dur-panel input[type=text]");
const commit = (inp, v) => { inp.value = v; inp.dispatchEvent(new window.Event("change", { bubbles: true })); };
const previewLines = () => [...document.querySelectorAll(".magik-dur-prev > div")].map((d) => d.textContent.replace(/\s+/g, " ").trim());
const chipsEl = (n) => W(n, "magik_duration_chips").element;

// Results print as they happen, so a crash part-way still shows what ran before it.
let total = 0, failed = 0;
const check = (name, ok, detail = "") => {
  total++; if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : "   <- " + detail}`);
};
process.on("uncaughtException", (e) => {
  total++; failed++;
  console.log(`FAIL  the probe itself crashed: ${e.message}`);
  console.log(`\n${total - failed}/${total} passed`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
});

// ── 1. editing must not destroy the panel (focus, pills, list update in place) ──
{
  const n = makeNode(); open(n);
  const refs = [...document.querySelectorAll(".magik-dur-panel input")];
  fieldEl("STEP").focus();
  commit(fieldEl("FPS"), "30");
  check("1a editing FPS keeps every input in the document", refs.every((r) => r.isConnected),
    `${refs.filter((r) => r.isConnected).length}/${refs.length} still connected`);
  check("1b the field being tabbed to keeps focus", document.activeElement === fieldEl("STEP"));
  check("1c the recipe pill flips to Manual in place",
    pill("Manual")?.classList.contains("on") && !pill("MiniMax H3")?.classList.contains("on"));
  check("1d 'What it will send' reflects the new FPS", previewLines()[0]?.includes("90 frames"),
    previewLines()[0]);
  commit(allowedEl(), "4, 2, 2");
  check("1e allowed durations: normalised in place and list refreshed",
    allowedEl().value === "2, 4" && previewLines().length === 2 && allowedEl().isConnected,
    `${allowedEl().value} / ${previewLines().length} lines`);
  esc();
  const m = makeNode(); open(m); pill("Plain frames").click();
  check("1f a recipe pill still applies its numbers and updates the panel",
    W(m, "fps").value === 24 && W(m, "step").value === 1 && W(m, "plus").value === 0 &&
    pill("Plain frames").classList.contains("on"));
  esc();
}

// ── 2. the panel must read `seconds` when you act, not when it was built ──
{
  const n = makeNode(); setSec(n, 5); open(n);
  [...chipsEl(n).querySelectorAll(".magik-chip")].find((c) => c.textContent === "10s").click();
  pill("Slider").click();
  check("2a a pick-mode pill keeps a seconds value changed while the panel was open", W(n, "seconds").value === 10,
    `seconds = ${W(n, "seconds").value}`);
  esc();
  const m = makeNode(); setSec(m, 5); open(m);
  [...chipsEl(m).querySelectorAll(".magik-chip")].find((c) => c.textContent === "10s").click();
  commit(allowedEl(), "2, 20");
  check("2b editing allowed durations keeps it too", W(m, "seconds").value === 10, `seconds = ${W(m, "seconds").value}`);
  esc();
}

// ── 3. numbers typed in the panel are clamped to the widget's limits ──
{
  const n = makeNode(); open(n);
  commit(fieldEl("FPS"), "-5");
  check("3a FPS -5 is clamped to the minimum", W(n, "fps").value === 0 && fieldEl("FPS").value === "0",
    `widget ${W(n, "fps").value}, field '${fieldEl("FPS").value}'`);
  commit(fieldEl("FPS"), "5000");
  check("3b FPS 5000 is clamped to the maximum", W(n, "fps").value === 1000 && fieldEl("FPS").value === "1000");
  commit(fieldEl("STEP"), "999999999");
  check("3c STEP 999999999 is clamped to 100000", W(n, "step").value === 100000);
  commit(fieldEl("STEP"), "17.9");
  check("3d STEP 17.9 becomes the integer 17", W(n, "step").value === 17 && fieldEl("STEP").value === "17");
  commit(fieldEl("PLUS"), "-3");
  check("3e PLUS -3 is clamped to 0", W(n, "plus").value === 0);
  commit(fieldEl("LEAST"), "2000000");
  check("3f LEAST 2000000 is clamped to 1000000", W(n, "min_frames").value === 1000000);
  const before = W(n, "plus").value; const f = fieldEl("PLUS");
  commit(f, "abc");
  check("3g junk is not applied, the field reverts, and is marked bad",
    W(n, "plus").value === before && f.value === String(before) && f.closest(".magik-dur-fld").classList.contains("bad"),
    `widget ${W(n, "plus").value}, field '${f.value}', bad=${f.closest(".magik-dur-fld").classList.contains("bad")}`);
  esc();
  const m = makeNode(); W(m, "fps").options = { min: 1, max: 60 }; open(m);
  commit(fieldEl("FPS"), "0");   check("3h the widget's own min is honoured", W(m, "fps").value === 1);
  commit(fieldEl("FPS"), "100"); check("3i the widget's own max is honoured", W(m, "fps").value === 60);
  esc();
}

// ── 4. the current length only has to fit the way it is picked ──
{
  const n = makeNode(); setSec(n, 30); open(n); pill("Type it").click();
  check("4a switching to 'Type it' never changes the length", W(n, "seconds").value === 30, `seconds = ${W(n, "seconds").value}`);
  commit(allowedEl(), "2, 4");
  check("4b editing allowed durations in Type-it mode leaves it alone", W(n, "seconds").value === 30, `seconds = ${W(n, "seconds").value}`);
  esc();
  const m = makeNode(); setSec(m, 30); open(m); pill("Buttons").click();
  check("4c switching to Buttons still clamps to the longest button", W(m, "seconds").value === 10, `seconds = ${W(m, "seconds").value}`);
  esc();
  const k = makeNode(); k.properties.magik_duration_chips = [3, 5]; setSec(k, 7); open(k); pill("Slider").click();
  check("4d switching to Slider keeps a length inside the slider's own range", W(k, "seconds").value === 7, `seconds = ${W(k, "seconds").value}`);
  esc();
}

// ── 5. the panel opens in the node's accent ──
{
  const n = makeNode(); n.properties.magik_duration_accent = "#00ff00"; open(n);
  const got = document.querySelector(".magik-dur-panel").style.getPropertyValue("--magik-dur-acc");
  check("5 the panel opens in the node's accent colour", got === "#00ff00", `panel var '${got}'`);
  esc();
}

// ── 8. closing commits the list exactly like Enter does ──
{
  const n = makeNode(); setSec(n, 30); open(n);
  allowedEl().value = "2, 4"; esc();
  check("8a closing with a typed list clamps seconds like Enter does",
    JSON.stringify(n.properties.magik_duration_chips) === "[2,4]" && W(n, "seconds").value === 4,
    `chips ${JSON.stringify(n.properties.magik_duration_chips)}, seconds ${W(n, "seconds").value}`);
  const m = makeNode(); setSec(m, 30); open(m); esc();
  check("8b opening and closing without editing changes nothing", W(m, "seconds").value === 30 && m.properties.magik_duration_chips === undefined,
    `seconds ${W(m, "seconds").value}, chips ${JSON.stringify(m.properties.magik_duration_chips)}`);
}

// ── 10. a rebuild must not push the panel off screen ──
{
  const n = makeNode(); open(n); const p = document.querySelector(".magik-dur-panel");
  p.getBoundingClientRect = () => ({ left: 100, top: 700, width: 330, height: 400, right: 430, bottom: 1100 });
  p.style.top = "700px";
  pill("Wan 2.x").click();
  const want = `${window.innerHeight - 400 - 8}px`;
  check("10 after a rebuild the panel is pulled back on screen", p.style.top === want, `top ${p.style.top}, want ${want}`);
  esc();
}

// ── 11. the panel follows changes made to the node underneath it ──
{
  const n = makeNode(); open(n);
  const draw = () => nodeType.prototype.onDrawForeground.call(n);
  W(n, "fps").value = 30; draw();
  check("11a an outside FPS change shows up in the open panel",
    fieldEl("FPS").value === "30" && previewLines()[0]?.includes("90 frames"), `FPS '${fieldEl("FPS").value}', ${previewLines()[0]}`);
  fieldEl("STEP").focus(); fieldEl("STEP").value = "9";
  W(n, "step").value = 4; draw();
  check("11b ...but never overwrites the field being typed in", fieldEl("STEP").value === "9", `STEP '${fieldEl("STEP").value}'`);
  W(n, "recipe").value = "Custom formula"; draw();
  check("11c an outside switch to Custom formula rebuilds the panel for it",
    !!document.querySelector(".magik-dur-panel textarea"));
  esc();
}

// ── 13. colour: pin / unpin / feedback ──
{
  localStorage.clear();
  const n = makeNode(); open(n);
  const col = document.querySelector(".magik-dur-panel input[type=color]");
  col.value = "#123456"; col.dispatchEvent(new window.Event("change", { bubbles: true }));
  check("13a picking a colour pins it to the node", n.properties.magik_duration_accent === "#123456");
  pill("Use default colour")?.click();
  check("13b 'Use default colour' unpins the node and the buttons follow the default",
    n.properties.magik_duration_accent === undefined &&
    chipsEl(n).style.getPropertyValue("--magik-dur-acc") === "" && col.value === "#f66744",
    `prop ${n.properties.magik_duration_accent}, chips var '${chipsEl(n).style.getPropertyValue("--magik-dur-acc")}', picker ${col.value}`);
  const p2 = pill("New Duration nodes"); p2?.click();
  check("13c saving a default gives visible feedback and is stored",
    !!p2?.classList.contains("on") && localStorage.getItem("magik-duration:default-accent") === col.value);
  esc();
}

// ── 14. dragging the header ──
{
  const n = makeNode(); open(n);
  const p = document.querySelector(".magik-dur-panel"), head = p.querySelector(".magik-dur-hd");
  p.style.left = "100px"; p.style.top = "100px";
  p.getBoundingClientRect = () => ({ left: 100, top: 100, width: 330, height: 300, right: 430, bottom: 400 });
  const ev = (type, init) => head.dispatchEvent(new window.MouseEvent(type, { bubbles: true, ...init }));
  ev("pointerdown", { button: 2, buttons: 2, clientX: 10, clientY: 10 });
  ev("pointermove", { buttons: 1, clientX: 60, clientY: 60 });
  check("14a a right-click on the header does not start a drag", p.style.left === "100px", `left ${p.style.left}`);
  ev("pointerup", {});
  ev("pointerdown", { button: 0, buttons: 1, clientX: 10, clientY: 10 });
  ev("pointermove", { buttons: 1, clientX: 60, clientY: 40 });
  check("14b a left-drag moves the panel", p.style.left === "150px" && p.style.top === "130px", `${p.style.left}, ${p.style.top}`);
  ev("pointerup", {});
  ev("pointermove", { buttons: 1, clientX: 300, clientY: 300 });
  check("14c after release the panel no longer follows the pointer", p.style.left === "150px", `left ${p.style.left}`);
  esc();
}

// ── 16. the settings gear must be reachable in every pick mode ──
{
  const n = makeNode();
  check("16a the gear lives in the readout row, not in the chips row",
    !!gearIn(W(n, "magik_duration_preview")) && !gearIn(W(n, "magik_duration_chips")));
  for (const [mode, label] of [["buttons", "Buttons"], ["slider", "Slider"], ["number", "Type it"]]) {
    const m = makeNode(); m.properties.magik_duration_pick = mode; W(m, "seconds").callback(W(m, "seconds").value);
    const g = visibleGear(m);
    check(`16b ${label}: a gear is in a row that is shown`, !!g);
    esc(); g?.click();
    check(`16c ${label}: clicking it opens the panel`, !!document.querySelector(".magik-dur-panel"));
    esc();
  }
  const k = makeNode();
  for (let i = 0; i < 5; i++) { setSec(k, 3 + i); W(k, "magik_duration_preview").renderPreview(); }
  check("16d repainting the readout never duplicates or loses the gear",
    k.widgets.filter((w) => gearIn(w)).length === 1 && gearIn(W(k, "magik_duration_preview")));
  const d = makeNode(); esc();
  W(d, "magik_duration_chips").element.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  check("16e double-clicking the chips row still opens the panel", !!document.querySelector(".magik-dur-panel"));
  esc();
}

// ── 15. a workflow saved with a recipe that no longer exists ──
{
  const n = makeNode(); W(n, "recipe").value = "Wan 3.0 (removed recipe)"; setSec(n, 5); open(n);
  check("15a the panel opens and no recipe pill is lit",
    !!document.querySelector(".magik-dur-panel") && ![...document.querySelectorAll(".magik-dur-pill.on")].some((p) =>
      ["MiniMax H3", "Wan 2.x", "Hunyuan", "LTX", "Plain frames", "Custom formula", "Manual"].includes(p.textContent)));
  commit(fieldEl("FPS"), "30");
  check("15b editing a number works and the list uses the numbers on the node",
    W(n, "fps").value === 30 && previewLines()[0]?.includes("90 frames"), `fps ${W(n, "fps").value}, ${previewLines()[0]}`);
  check("15c ...and the stale recipe name flips to Manual, like for a known recipe",
    W(n, "recipe").value === "Manual" && pill("Manual")?.classList.contains("on"), `recipe '${W(n, "recipe").value}'`);
  esc();
  // a known recipe edited by hand flips too, and Manual / Custom formula stay as they are
  const k = makeNode(); open(k); commit(fieldEl("FPS"), "30");
  check("15d a known recipe still flips to Manual on a hand edit", W(k, "recipe").value === "Manual");
  esc();
  const c = makeNode(); W(c, "recipe").value = "Custom formula"; W(c, "recipe").callback("Custom formula");
  W(c, "fps").value = 30; W(c, "fps").callback(30);
  check("15e Custom formula is left alone by a number edit", W(c, "recipe").value === "Custom formula");
}

esc();
check("no uncaught error in any handler during the whole run", uncaught.length === 0, uncaught.slice(0, 2).join(" | "));
console.log(`\n${total - failed}/${total} passed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
