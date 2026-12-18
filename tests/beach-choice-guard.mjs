import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import {
  BEACH_PENDING_PREF,
  BEACH_RECOVERY_PREF,
  beachChoiceReady,
  parseBeachMinuteProperty,
  parsePendingBeachCoords,
  planBeachRecovery,
  quarantinedBeachMinutes,
  verifyBeachCombTransition,
} from "../src/runtime/beach-action-guard.ts";

assert.equal(beachChoiceReady(true, true, 504, 504, 1388), true);
assert.equal(beachChoiceReady(true, true, "2342", 2342, 1388), false);
assert.equal(parseBeachMinuteProperty("2342"), 2342);
assert.equal(beachChoiceReady(true, true, parseBeachMinuteProperty("2342"), 2342, 1388), true);
for (const raw of ["", "0", "0001", "2342 ", "2.342e3", "1.5", "-1", "10001", "abc"]) {
  assert.equal(Number.isNaN(parseBeachMinuteProperty(raw)), true, raw);
}
assert.equal(parseBeachMinuteProperty("1"), 1);
assert.equal(parseBeachMinuteProperty("10000"), 10000);
assert.equal(beachChoiceReady(false, true, 504, 504, 1388), false); // observed failure
assert.equal(beachChoiceReady(true, true, 504, 504, 1234), false); // unrelated choice
assert.equal(beachChoiceReady(true, false, 504, 504, 1388), false);
assert.equal(beachChoiceReady(true, true, 503, 504, 1388), false);
assert.equal(beachChoiceReady(true, true, 0, 0, 1388), false);
assert.equal(beachChoiceReady(true, true, 10001, 10001, 1388), false);
// KoLmafia BeachManager only flips the targeted _beachLayout cell to 'c'
// when the raw server response actually contains "You comb". gCLI prints
// "Combing square" on request registration, BEFORE successful completion.
// Require exact one-action resource debit AND server-parsed target tile state.
const free = {
  beforeLayout: "4:rrrrrrrrrr,5:rrrrrrrrrr",
  afterLayout: "4:crrrrrrrrr,5:rrrrrrrrrr",
  beforeMinute: 504,
  afterMinute: 504,
  expectedMinute: 504,
  row: 4,
  column: 0,
  freeBefore: 5,
  freeAfter: 6,
  adventuresBefore: 100,
  adventuresAfter: 100,
  freeOnly: true,
};
assert.deepEqual(verifyBeachCombTransition(free), {
  verified: true,
  reason: "single-spend-tile-flipped",
  spend: "free",
  tileFlipped: true,
});
const paid = {
  ...free,
  freeBefore: 11,
  freeAfter: 11,
  adventuresBefore: 100,
  adventuresAfter: 99,
  freeOnly: false,
};
assert.deepEqual(verifyBeachCombTransition(paid), {
  verified: true,
  reason: "single-spend-tile-flipped",
  spend: "paid",
  tileFlipped: true,
});
// An already-combed square cannot flip again. One exact resource debit is
// required, rather than mistaking stale layout or request text for success.
const combed = { ...paid, beforeLayout: paid.afterLayout };
assert.deepEqual(verifyBeachCombTransition(combed), {
  verified: true,
  reason: "single-spend-already-combed",
  spend: "paid",
  tileFlipped: false,
});
// Regression from beach minute 5385: row 4, zero-based column 7 is 'C'.
// The command returned native loot and a single spend, yet the cached
// beach layout still showed 'C' rather than transitioning to 'c'.
const castle = {
  ...paid,
  beforeMinute: 5385,
  afterMinute: 5385,
  expectedMinute: 5385,
  row: 4,
  column: 7,
  beforeLayout: "4:rrrrrrrCrr,7:rrrrrrCrrr",
  afterLayout: "4:rrrrrrrCrr,7:rrrrrrCrrr",
  nativeOutput: [
    "Combing square 4,8 (5385 minutes down the beach)",
    "You acquire an item: cyan seashell",
    "You acquire grain of sand (3)",
  ].join("\n"),
};
assert.deepEqual(verifyBeachCombTransition(castle), {
  verified: true,
  reason: "single-spend-castle-native-result-with-stale-layout",
  spend: "paid",
  tileFlipped: false,
});
assert.equal(
  verifyBeachCombTransition({
    ...castle,
    nativeOutput:
      "You carefully demolish the sand castle and comb the area into a nice flat sand parking lot.",
  }).verified,
  true,
);
for (const nativeOutput of [
  "Combing square 4,8 (5385 minutes down the beach)",
  "",
  "You acquire an effect: something unrelated",
]) {
  assert.equal(verifyBeachCombTransition({ ...castle, nativeOutput }).verified, false);
}
assert.equal(verifyBeachCombTransition({ ...castle, adventuresAfter: 100 }).verified, false);
assert.equal(verifyBeachCombTransition({ ...castle, freeOnly: true }).verified, false);
assert.equal(
  verifyBeachCombTransition({ ...castle, afterLayout: "4:rrrrrrrrrr,7:rrrrrrCrrr" }).verified,
  false,
);
assert.equal(
  verifyBeachCombTransition({ ...castle, beforeLayout: "4:rrrrrrrrrr,7:rrrrrrCrrr" }).verified,
  false,
);
const fail = (e, reason) => {
  const result = verifyBeachCombTransition(e);
  assert.equal(result.verified, false, reason);
  assert.equal(result.reason, reason);
};
fail({ ...free, freeAfter: 5 }, "no-exactly-one-verified-spend");
fail({ ...paid, adventuresAfter: 100 }, "no-exactly-one-verified-spend");
fail({ ...paid, adventuresAfter: 98 }, "no-exactly-one-verified-spend");
fail({ ...free, adventuresAfter: 99 }, "no-exactly-one-verified-spend");
fail({ ...paid, freeAfter: 12 }, "invalid-resource-counters");
fail({ ...paid, afterLayout: paid.beforeLayout }, "no-target-tile-confirmation");
fail({ ...combed, adventuresAfter: 100 }, "no-exactly-one-verified-spend");
fail({ ...free, afterLayout: "4:rrrrrrrrrr,5:crrrrrrrrr" }, "no-target-tile-confirmation");
fail({ ...free, afterMinute: 505 }, "coordinate-or-minute-mismatch");
fail({ ...free, expectedMinute: 505 }, "coordinate-or-minute-mismatch");
fail({ ...free, column: 10 }, "coordinate-or-minute-mismatch");
fail({ ...free, row: 0 }, "coordinate-or-minute-mismatch");
fail({ ...paid, freeOnly: true }, "no-exactly-one-verified-spend");
// A console transcript containing "You comb" or "Combing square" is not
// a substitute for actual state/resource changes.

const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const combStart = source.indexOf("function _comb(tile: BeachTile): void");
const combEnd = source.indexOf("function deterministicRandom", combStart);
assert.ok(combStart > 0 && combEnd > combStart);
const comb = source.slice(combStart, combEnd);
const traceStart = source.indexOf("function captureTargetPrediction(");
const traceEnd = source.indexOf("function sessionDelta(", traceStart);
const trace = source.slice(traceStart, traceEnd);
assert.ok(trace.includes("activeRouteSnapshot?.candidates.find("));
assert.ok(trace.includes('score_provenance: "frozen-route-pre-score-not-a-fresh-prediction"'));
assert.ok(
  trace.indexOf("if (autoTraceWaterSheepRun)") < trace.indexOf("return traceTargetPrediction("),
);
assert.ok(comb.includes("if (autoTraceWaterSheepRun && preActionPrediction?.error)"));
assert.ok(source.includes("activeRouteSnapshot = null;"));
assert.ok(source.includes("preparedRouteSnapshot = snapshot;"));
assert.ok(
  source.includes("const frozenScoredSnapshot = frozenRoute ? preparedRouteSnapshot : null;"),
);
assert.equal(
  (source.match(/fileToBuffer\("don_combo_matrix_runtime.json"\)/g) || []).length >= 2,
  true,
  "Snapshot remains available for read-only preview and initial route load",
);
assert.ok(trace.includes("if (!autoTraceWaterSheepRun && handlingChoice())"));

// Model I/O must happen before live beach choice opens, not while the
// choice/coords are being used. Only one native comb command is allowed.
assert.ok(comb.indexOf("captureTargetPrediction(minute, row, column)") >= 0);
assert.ok(
  comb.indexOf("captureTargetPrediction(minute, row, column)") <
    comb.indexOf("runChoice(1, false, `minutes=${minute}`)"),
);
assert.equal((comb.match(/cliExecuteOutput\(`beach comb/g) || []).length, 1);
assert.ok(comb.includes('cliExecute("beach visit")'));
assert.ok(comb.includes('property.getString("_beachLayout") !== layoutString'));

// Pending action recorded before native request; clear only after success.
// All action paths call the guarded helper, never a naked CLI action.
const pending = comb.indexOf('setProperty("don_combo_last_run_unverified_action", coords)');
const request = comb.indexOf("cliExecuteOutput(`beach comb");
const receipt = comb.indexOf("verifyBeachCombTransition({");
const cleared = comb.indexOf('setProperty("don_combo_last_run_unverified_action", "")');
assert.ok(pending > 0 && pending < request && request < receipt && receipt < cleared);
assert.ok(
  comb.indexOf("if (activeSpendCheckpoint)") > receipt &&
    comb.indexOf("if (activeSpendCheckpoint)") < cleared,
);
assert.match(source, /Beach Comb recovery blocked:.*No new combs started/);
assert.ok(source.indexOf("recoverPriorBeachAction();") < source.indexOf("const freeRemaining ="));
assert.match(source, /activeSpendCheckpoint = \{/);
assert.match(source, /activeSpendCheckpoint = null/);
assert.equal(
  (source.match(/setProperty\("don_combo_last_run_unverified_action", ""\)/g) || []).length,
  1,
  "Normal action only clears on verified receipt; recovery uses the separate interlock",
);
assert.equal((comb.match(/performVerifiedComb\(/g) || []).length, 6);
assert.ok(comb.indexOf("performVerifiedComb(") < comb.indexOf("finishObservation("));
assert.ok(!comb.includes("nativeBeachCombReceipt"));
assert.ok(
  comb.includes('beforeLayout: property.getString("_beachLayout")') ||
    comb.includes('const beforeLayout = property.getString("_beachLayout")'),
);
assert.ok(comb.includes('afterLayout: property.getString("_beachLayout")'));
assert.ok(comb.includes('const freeBefore = get("_freeBeachWalksUsed", 0)'));
assert.ok(comb.includes("const adventuresBefore = myAdventures()"));
assert.ok(comb.includes("freeOnly: activeSpendCheckpoint?.freeOnly ?? false"));
assert.ok(
  comb.includes('const beachMinute = parseBeachMinuteProperty(getProperty("_beachMinutes"))'),
);
assert.equal(
  (comb.match(/parseBeachMinuteProperty\(getProperty\("_beachMinutes"\)\)/g) || []).length,
  4,
);
assert.equal((comb.match(/get\("_beachMinutes", 0\)/g) || []).length, 1); // diagnostic only

console.log(
  "Beach choice recovery, verified state/resource receipt, and no-retry boundaries: PASS",
);

// Legacy coordinate-only record, multiple recoveries, rollover and account scope.
const recoveryState = {
  player: 12345,
  gameday: 100,
  recoveredAt: "2026-12-17T12:00:00.000Z",
  freeUsed: 8,
  adventures: 10,
};
const ledger = planBeachRecovery("", "9343,5,9", recoveryState);
assert.equal(JSON.parse(ledger)[0].disposition, "unverified-abandoned");
assert.deepEqual([...quarantinedBeachMinutes(ledger, recoveryState.player, 100)], [9343]);
assert.equal(planBeachRecovery(ledger, "9343,5,9", recoveryState), ledger);
const multiple = planBeachRecovery(ledger, "6516,2,0", recoveryState);
assert.deepEqual([...quarantinedBeachMinutes(multiple, recoveryState.player, 100)], [9343, 6516]);
assert.equal(quarantinedBeachMinutes(multiple, recoveryState.player, 101).size, 0);
assert.equal(quarantinedBeachMinutes(multiple, 1234, 100).size, 0);
for (const coords of ["", "0,5,9", "10001,5,9", "9343,0,9", "9343,5,10", "9343,5,9 "])
  assert.throws(() => parsePendingBeachCoords(coords));
assert.throws(() => planBeachRecovery("garbage", "9343,5,9", recoveryState));
assert.throws(() => planBeachRecovery("", "9343,5,9", { ...recoveryState, freeUsed: 12 }));

// Exercise actual startup recovery in a simulated KoLmafia runtime. No
// network, game actions, model calls, or invented verified receipts.
const recoverySource = source
  .slice(source.indexOf("function recoverPriorBeachAction("), source.indexOf("function _comb("))
  .replace("(): void", "()");
function simulate({
  choice = 0,
  pending = "9343,5,9",
  failWrite = false,
  failExit = false,
  failClear = false,
  exitSpends = false,
  combat = false,
  journal = "",
} = {}) {
  const prefs = new Map([
    [BEACH_PENDING_PREF, pending],
    [BEACH_RECOVERY_PREF, journal],
  ]);
  const calls = [];
  let adventures = recoveryState.adventures;
  const context = {
    BEACH_PENDING_PREF,
    BEACH_RECOVERY_PREF,
    parsePendingBeachCoords,
    planBeachRecovery,
    getProperty: (key) => prefs.get(key) || "",
    setProperty: (key, value) => {
      calls.push(key);
      if (!(failWrite && key === BEACH_RECOVERY_PREF) && !(failClear && key === BEACH_PENDING_PREF))
        prefs.set(key, value);
    },
    myId: () => String(recoveryState.player),
    gamedayToInt: () => recoveryState.gameday,
    currentRound: () => (combat ? 1 : 0),
    fightFollowsChoice: () => false,
    choiceFollowsFight: () => false,
    inMultiFight: () => false,
    handlingChoice: () => choice !== 0,
    lastChoice: () => choice,
    get: () => recoveryState.freeUsed,
    myAdventures: () => adventures,
    runChoice: (option) => {
      calls.push(option);
      assert.equal(choice, 1388);
      assert.equal(option, 5);
      if (!failExit) choice = 0;
      if (exitSpends) adventures--;
    },
    safeToKmail: () => choice === 0 && !combat,
    print: () => {},
    HIGHLIGHT: "blue",
  };
  let error;
  try {
    runInNewContext(recoverySource + "\nrecoverPriorBeachAction();", context);
  } catch (caught) {
    error = caught;
  }
  return { prefs, calls, error };
}
const recovered = simulate({ choice: 1388 });
assert.equal(recovered.error, undefined);
assert.deepEqual(recovered.calls, [BEACH_RECOVERY_PREF, 5, BEACH_PENDING_PREF]);
assert.equal(recovered.prefs.get(BEACH_PENDING_PREF), "");
assert.ok(
  quarantinedBeachMinutes(recovered.prefs.get(BEACH_RECOVERY_PREF), recoveryState.player, 100).has(
    9343,
  ),
);
assert.deepEqual(simulate({ pending: "" }).calls, []);
for (const options of [
  { choice: 1234 },
  { combat: true },
  { failWrite: true },
  { choice: 1388, failExit: true },
  { choice: 1388, exitSpends: true },
  { journal: "bad JSON" },
]) {
  const blocked = simulate(options);
  assert.ok(blocked.error);
  assert.equal(blocked.prefs.get(BEACH_PENDING_PREF), "9343,5,9");
  assert.ok(!blocked.calls.includes(BEACH_PENDING_PREF));
}
const uncleared = simulate({ failClear: true });
assert.ok(uncleared.error);
assert.equal(uncleared.prefs.get(BEACH_PENDING_PREF), "9343,5,9");
assert.equal(simulate({ journal: uncleared.prefs.get(BEACH_RECOVERY_PREF) }).error, undefined);
assert.equal(simulate({ journal: ledger }).prefs.get(BEACH_RECOVERY_PREF), ledger);
assert.ok(source.includes("!currentBeachQuarantine().has(tile.minute)"));
assert.ok(source.includes("!quarantine.has(candidate.minute)"));
assert.ok(source.includes("currentBeachQuarantine().has(minute)"));
const runtime = readFileSync(new URL("../src/don_combo_runtime.ts", import.meta.url), "utf8");
assert.equal((runtime.match(/!quarantine.has\(t(?:ile)?\.minute\)/g) || []).length, 2);
console.log("Beach action self-recovery, quarantine, rollover and no-replay regression: PASS");
// 9472,3,0 was rough. The pre-combed planned target led to a fallback.
// KoLmafia displays the column as 1 and left the cached layout unchanged.
const layout9472 =
  "3:rrrrrrrrrr,4:rrrrrrrrrr,5:rrrcrrrrrr,6:rrrrrrcrrr,7:rrrrrrrrrr,8:rcrrcrrrrr,9:rrrrrrrrrr,10:rrrrrrrrrr";
const rough = {
  ...paid,
  beforeLayout: layout9472,
  afterLayout: layout9472,
  expectedMinute: 9472,
  beforeMinute: 9472,
  afterMinute: 9472,
  row: 3,
  column: 0,
  nativeOutput: [
    "Combing square 3,1 (9472 minutes down the beach)",
    "You acquire an item: gray seashell",
    "You acquire grain of sand (2)",
  ].join("\n"),
  sandGained: 2,
};
assert.deepEqual(verifyBeachCombTransition(rough), {
  verified: true,
  reason: "single-spend-rough-sand-inventory-with-stale-layout",
  spend: "paid",
  tileFlipped: false,
});
assert.equal(
  verifyBeachCombTransition({
    ...rough,
    freeBefore: 5,
    freeAfter: 6,
    adventuresAfter: 100,
    freeOnly: true,
  }).spend,
  "free",
);
// Local inventory remains authoritative if logging is disabled.
assert.equal(verifyBeachCombTransition({ ...rough, nativeOutput: "" }).verified, true);
for (const override of [
  { sandGained: undefined },
  { sandGained: 0 },
  { sandGained: -1 },
  { sandGained: 0.5 },
  { freeOnly: true },
  { adventuresAfter: 100 },
  { adventuresAfter: 98 },
  { freeBefore: 10 },
  { afterMinute: 9471 },
  { beforeMinute: 9471 },
  { nativeOutput: rough.nativeOutput.replace("3,1", "3,2") },
  { nativeOutput: rough.nativeOutput.replace("9472", "9471") },
  { nativeOutput: rough.nativeOutput + "\n" + rough.nativeOutput },
  { afterLayout: layout9472.replace("3:rr", "3:rc") },
  ...["3:trrrrrrrrr", "3:Wrrrrrrrrr", "3:rrrrrrrrrr,3:rrrrrrrrrr", "3:rrrrrrrrrr,bad"].map(
    (layout) => ({ beforeLayout: layout, afterLayout: layout }),
  ),
]) {
  assert.equal(
    verifyBeachCombTransition({ ...rough, ...override }).verified,
    false,
    JSON.stringify(override),
  );
}
console.log("Rough sand receipt at 9472 with unchanged layout and exact inventory delta: PASS");
