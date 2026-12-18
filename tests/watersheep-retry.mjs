import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const bundle = readFileSync(
  new URL("../dist/scripts/don_combo/don_combo_runtime.js", import.meta.url),
  "utf8",
);
const tiles = readFileSync(new URL("../mafia/data/raretiles.json", import.meta.url), "utf8");
const success = JSON.stringify({
  answers: { tile_class: { probabilities: { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 } } },
});
const snapshot = "don_combo_matrix_runtime.json";

// Exercise the actual bundled route builder. No gameplay APIs are provided.
function fixture(reply, endpoint = "http://172.29.0.1:8768/v1/kolmafia") {
  const calls = [],
    waits = [],
    messages = [],
    progress = [];
  const files = { "raretiles.json": tiles };
  const prefs = { don_combo_watersheep_endpoint: endpoint };
  const km = {
    fileToBuffer: (path) => files[path] || "",
    bufferToFile: (body, path) => {
      files[path] = body;
      return true;
    },
    appendBufferToFile: () => true,
    getProperty: (key) => prefs[key] || "",
    setProperty: (key, value) => {
      prefs[key] = value;
    },
    myId: () => 123,
    gamedayToInt: () => 7,
    print: (text) => messages.push(text),
    waitq: (seconds) => waits.push(seconds),
    urlEncode: encodeURIComponent,
    visitUrl: (url, post, encoded) => {
      assert.ok(post && encoded && url.startsWith(endpoint + "?request="));
      calls.push(url);
      return reply(calls.length, prefs);
    },
  };
  const api = {};
  vm.runInNewContext(bundle, {
    exports: api,
    require: (name) => {
      assert.equal(name, "kolmafia");
      return km;
    },
  });
  const run = () => api.prepareWaterSheepRoute(25, (done, total) => progress.push([done, total]));
  return { run, api, calls, waits, messages, progress, files, prefs, km };
}

const normal = fixture(() => success);
normal.run();
assert.equal(normal.calls.length, 26);
assert.equal(normal.progress.length, 26);
assert.deepEqual(normal.waits, []);
const transient = fixture((i) => (i === 21 ? "" : success));
transient.run();
assert.equal(transient.calls.length, 27);
assert.equal(transient.calls[20], transient.calls[21]);
assert.deepEqual(transient.waits, [1]);
assert.deepEqual(transient.progress, normal.progress);
assert.equal(new Set(transient.calls).size, 26);
assert.equal(JSON.parse(transient.files[snapshot]).watersheep.status, "ready");

const recovered = fixture((i) => {
  if (i === 26)
    throw new Error(
      "IOException retrieving server reply (PRIVATE_EVIDENCE) -- HTTP/1.1 header parser received no bytes.",
    );
  if (i === 27) return JSON.stringify({ error: "watersheep_failure: IncompleteRead" });
  return success;
});
recovered.run();
assert.equal(recovered.calls.length, 28);
assert.equal(new Set(recovered.calls.slice(25)).size, 1);
assert.deepEqual(recovered.waits, [1, 2]);
assert.deepEqual(recovered.progress, normal.progress);
assert.doesNotMatch(recovered.messages.join(" "), /PRIVATE_EVIDENCE|request=/);
const ranked = (f) => JSON.parse(f.files[snapshot]).candidates.map((c) => [c.minute, c.utility]);
assert.deepEqual(ranked(recovered), ranked(normal));

function fails(f, expected) {
  f.files[snapshot] = "prior snapshot";
  assert.throws(f.run, expected);
  assert.equal(f.files[snapshot], "prior snapshot");
  assert.equal(f.prefs.don_combo_matrix_refresh_generation, undefined);
}
const down = fixture((i) => (i <= 20 ? success : " "));
fails(down, /20\/26 scored, empty adapter reply after 3 attempt.*no combs started/);
assert.deepEqual(down.waits, [1, 2]);
assert.equal(down.calls.length, 23);
assert.equal(down.progress.length, 20);

for (const bad of [
  "{",
  "null",
  "{}",
  '{"error":"watersheep_http_400"}',
  '{"error":"invalid_shadow_payload"}',
  JSON.stringify({ answers: { tile_class: { probabilities: { A: 1, B: -0.1 } } } }),
]) {
  const f = fixture(() => bad);
  fails(f, /no combs started/);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.waits, []);
}
const blocked = fixture(() => success, "http://8.8.8.8:8768/v1/kolmafia");
fails(blocked, /private IPv4/);
assert.equal(blocked.calls.length, 0);
const interrupted = fixture(() => "");
interrupted.km.waitq = () => {
  interrupted.prefs.don_combo_interrupt = "true";
};
fails(interrupted, /interrupted during pre-scoring/);
assert.equal(interrupted.calls.length, 1);

const hardStop = fixture(() => {
  throw new Error("aborted by user");
});
fails(hardStop, /scoring interrupted/);
assert.equal(hardStop.calls.length, 1);
const refresh = fixture(() => "");
refresh.api.main("");
assert.equal(refresh.calls.length, 1);
assert.equal(JSON.parse(refresh.files[snapshot]).watersheep.status, "offline");
const prediction = fixture(() => "");
assert.throws(() => prediction.api.traceTargetPrediction(9493, 7, 3), /empty adapter reply/);
assert.equal(prediction.calls.length, 1);
console.log(
  "WaterSheep pre-score retry, interruption, fail-closed route and single-shot observers PASS",
);
