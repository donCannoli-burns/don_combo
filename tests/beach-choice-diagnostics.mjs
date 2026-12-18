import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// No KoL requests, model calls, or game actions.
const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const start = source.indexOf("function _comb(tile: BeachTile): void");
const end = source.indexOf("function deterministicRandom", start);
assert.ok(start >= 0 && end > start, "expected _comb source window");
const comb = source.slice(start, end);

const phases = [
  "before_visit",
  "existing_grid",
  "before_wander",
  "after_wander",
  "guard_entry",
  "guard_not_ready",
  "after_reopen",
];
for (const phase of phases) {
  const marker = `logBeachChoiceState("${phase}")`;
  assert.ok(comb.includes(marker), `missing ${phase} snapshot`);
}
assert.ok(comb.includes("DON_COMBO_CHOICE_STATE phase=${phase}"));
assert.ok(comb.includes("handling=${handlingChoice()}"));
assert.ok(comb.includes("choice=${lastChoice()}"));
assert.ok(comb.includes('combing=${get("_beachCombing", false)}'));
assert.ok(comb.includes('minute=${get("_beachMinutes", 0)}'));
assert.ok(comb.includes('throw new Error("Beach choice state changed; no comb sent.")'));
const layoutError = 'throw new Error("Beach choice/layout mismatch after visit; no comb sent.")';
assert.ok(comb.includes(layoutError));
assert.doesNotMatch(comb, /cliExecute.*beach wander|choiceAdventure1388/);
assert.equal((comb.match(/runChoice\(1, false,/g) || []).length, 1);
assert.equal((comb.match(/cliExecuteOutput\(`beach comb/g) || []).length, 1);
assert.equal((comb.match(/cliExecute\("beach visit"\)/g) || []).length, 1);
const firstSnapshot = comb.indexOf('logBeachChoiceState("after_wander")');
const wanderCommand = comb.indexOf("runChoice(1, false,");
const firstGuard = comb.indexOf("ensureBeachChoice();");
assert.ok(firstSnapshot > wanderCommand);
assert.ok(firstSnapshot < firstGuard);
console.log("Beach choice passive diagnostics and fail-closed action boundary: PASS");

// Run the compiled transaction against the grid from the 9473 failure.
// The planned target (3,4) is combed, so the actual button must be (3,0).
const bundle = readFileSync(
  new URL("../dist/scripts/don_combo/doncombo.js", import.meta.url),
  "utf8",
);
function section(start, end) {
  const first = bundle.indexOf(start);
  const last = bundle.indexOf(end, first + 1);
  assert.ok(first >= 0 && last > first, start);
  return bundle.slice(first, last);
}
const program = [
  section("function _createForOfIteratorHelper(", "function _defineProperty"),
  section("function parseBeachMinuteProperty(", "// An ambiguous old action"),
  section("function visibleSandCastles(", "function sandCastleAction"),
  section("function _comb(tile)", "// Alright now this is pretty cool"),
  "_comb({ minute: 9473, row: 3, column: 4 });",
].join("\n");
const grid =
  "3:rrrrcrrcrr,4:rrrrrrrrrr,5:rrcrrrrrrr,6:rrrrcrrrrr,7:rrrcrrrrrr,8:rcrrrrrrrr,9:rrrrrrrrrr,10:rrrrrrrrrr";
const page =
  'You walk for 9,473 minutes and find a nice stretch of beach. <button name="coords" value="3,94730" type="submit">';
const pending = "don_combo_last_run_unverified_action";
function simulate(opts = {}) {
  let screen = opts.screen || "closed";
  let adventures = 10,
    sand = 8;
  const actions = [],
    events = [];
  const prefs = {
    _beachLayout: opts.layout ?? grid,
    _beachMinutes: opts.minute ?? "9473",
    _freeBeachWalksUsed: opts.free ? 5 : 11,
    [pending]: opts.pending || "",
  };
  const km = {
    getProperty: (key) => prefs[key] ?? "",
    setProperty: (key, value) => {
      assert.equal(key, pending);
      prefs[key] = value;
    },
    currentRound: () => (opts.fight ? 1 : 0),
    inMultiFight: () => false,
    fightFollowsChoice: () => false,
    choiceFollowsFight: () => false,
    handlingChoice: () => screen !== "closed",
    lastChoice: () => (screen === "other" ? 504 : 1388),
    availableChoiceOptions: () =>
      screen === "menu"
        ? { 1: "Go", 5: "Stop" }
        : screen === "grid"
          ? { 4: "(secret choice)" }
          : {},
    cliExecute: (cmd) => {
      actions.push(cmd);
      assert.equal(cmd, "beach visit");
      screen = "menu";
      return true;
    },
    runChoice: (option, automate, extra) => {
      if (option === 0) {
        assert.equal(screen, "grid");
        return opts.page ?? page;
      }
      actions.push("wander");
      assert.equal(screen, "menu");
      assert.deepEqual([option, automate, extra], [1, false, "minutes=9473"]);
      screen = "grid";
      if (opts.abort) throw Error("Unsupported choice adventure #1388");
      if (opts.debit) adventures--;
      return opts.empty ? "" : page;
    },
    cliExecuteOutput: (cmd) => {
      actions.push(cmd);
      assert.equal(prefs[pending], "9473,3,0");
      if (opts.free) prefs._freeBeachWalksUsed++;
      else adventures--;
      if (!opts.noLoot) sand += 2;
      screen = "menu";
      return "Combing square 3,1 (9473 minutes down the beach)\nYou acquire grain of sand (2)";
    },
    Item: { get: (name) => name },
    itemAmount: () => sand,
    myAdventures: () => adventures,
    print: () => {},
  };
  let error;
  try {
    runInNewContext(program, {
      kolmafia: km,
      BEACH_PENDING_PREF: pending,
      HIGHLIGHT: "blue",
      currentBeachQuarantine: () => new Set(opts.blocked ? [9473] : []),
      get: (key, fallback) =>
        key === "_beachCombing" ? screen === "grid" : (prefs[key] ?? fallback),
      getString: km.getProperty,
      captureTargetPrediction: () => null,
      activeShadowRun: null,
      activeRunInterface: null,
      activeLiveRareShare: null,
      activeSpendCheckpoint: opts.free
        ? { freeOnly: true, freeBefore: 5, adventuresBefore: 10 }
        : null,
      autoTraceWaterSheepRun: false,
      Session: { current: () => sand },
      sessionDelta: (before) => ({ items: { "grain of sand": sand - before }, meat: 0 }),
      recordBeachObservation: (...args) => events.push(args),
    });
  } catch (e) {
    error = e;
  }
  return { actions, events, error, pending: prefs[pending] };
}
for (const [screen, prefix] of [
  ["closed", ["beach visit", "wander"]],
  ["menu", ["wander"]],
  ["grid", []],
]) {
  for (const free of [false, true]) {
    const r = simulate({ screen, free });
    assert.ifError(r.error);
    assert.deepEqual(r.actions, [...prefix, "beach comb 3 0"]);
    assert.equal(r.events.length, 1);
    assert.equal(r.events[0][2], "rough_fallback");
    assert.equal(r.pending, "");
  }
}
for (const options of [
  { screen: "other" },
  { screen: "unknown" },
  { fight: true },
  { blocked: true },
  { pending: "9472,3,0" },
  { minute: "9472" },
  { layout: grid + ",3:rrrrrrrrrr" },
  { page: page.replace("9,473", "9,472") },
  { page: page.replace("94730", "94729") },
]) {
  const r = simulate({ screen: "grid", ...options });
  assert.ok(r.error);
  assert.deepEqual(r.actions, []);
  assert.equal(r.events.length, 0);
  assert.equal(r.pending, options.pending || "");
}
for (const options of [{ empty: true }, { abort: true }, { debit: true }]) {
  const r = simulate(options);
  assert.ok(r.error);
  assert.deepEqual(r.actions, ["beach visit", "wander"]);
  assert.equal(r.pending, "");
  assert.equal(r.events.length, 0);
}
const ambiguous = simulate({ screen: "grid", noLoot: true });
assert.match(String(ambiguous.error), /no-target-tile-confirmation/);
assert.equal(ambiguous.pending, "9473,3,0");
assert.deepEqual(ambiguous.actions, ["beach comb 3 0"]);
assert.equal(ambiguous.events.length, 0);
console.log("1388 menu, interrupted 9473 grid, paid/free fallback and no replay PASS");
