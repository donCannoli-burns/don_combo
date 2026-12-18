// Pure guards for the Beach Comb choice/action boundary.
// Tested offline; no KoL I/O or model inference lives in this module.
// Libram classifies _beachMinutes as a string property. Parse it strictly
// before any strict numeric comparison; malformed values must fail closed.
export function parseBeachMinuteProperty(raw: string): number {
  if (!/^[1-9]\d{0,4}$/.test(raw)) return Number.NaN;
  const minute = Number(raw);
  return minute <= 10000 ? minute : Number.NaN;
}

export function beachChoiceReady(
  handlingChoice: boolean,
  beachCombing: boolean,
  currentMinute: number,
  expectedMinute: number,
  activeChoice: number,
): boolean {
  return (
    handlingChoice &&
    activeChoice === 1388 &&
    beachCombing &&
    Number.isInteger(expectedMinute) &&
    expectedMinute >= 1 &&
    expectedMinute <= 10000 &&
    currentMinute === expectedMinute
  );
}

type NativeCombEvidence = {
  beforeLayout: string;
  afterLayout: string;
  beforeMinute: number;
  afterMinute: number;
  expectedMinute: number;
  row: number;
  column: number;
  freeBefore: number;
  freeAfter: number;
  adventuresBefore: number;
  adventuresAfter: number;
  freeOnly: boolean;
  nativeOutput?: string;
  sandGained?: number;
};

export type VerifiedCombTransition = {
  verified: boolean;
  reason: string;
  spend: "free" | "paid" | null;
  tileFlipped: boolean;
};

// KoLmafia BeachManager.parseCombUsage updates a non-combed tile to 'c'
// only on a successful COMB server response. Already-combed tiles cannot
// flip again, so a single verifiable resource debit is also required.
// Native command output alone is not a receipt. Castles additionally need
// an exact one-action resource debit before stale-layout evidence is accepted.
export function verifyBeachCombTransition(e: NativeCombEvidence): VerifiedCombTransition {
  const failed = (reason: string): VerifiedCombTransition => ({
    verified: false,
    reason,
    spend: null,
    tileFlipped: false,
  });
  if (
    !Number.isInteger(e.row) ||
    e.row < 1 ||
    e.row > 10 ||
    !Number.isInteger(e.column) ||
    e.column < 0 ||
    e.column > 9 ||
    !Number.isInteger(e.expectedMinute) ||
    e.expectedMinute < 1 ||
    e.expectedMinute > 10000 ||
    e.beforeMinute !== e.expectedMinute ||
    e.afterMinute !== e.expectedMinute
  )
    return failed("coordinate-or-minute-mismatch");
  if (
    !Number.isInteger(e.freeBefore) ||
    !Number.isInteger(e.freeAfter) ||
    e.freeBefore < 0 ||
    e.freeAfter < 0 ||
    e.freeBefore > 11 ||
    e.freeAfter > 11 ||
    !Number.isInteger(e.adventuresBefore) ||
    !Number.isInteger(e.adventuresAfter) ||
    e.adventuresBefore < 0 ||
    e.adventuresAfter < 0
  )
    return failed("invalid-resource-counters");

  const freeSpent = e.freeAfter === e.freeBefore + 1 && e.adventuresAfter === e.adventuresBefore;
  const paidSpent = e.freeAfter === e.freeBefore && e.adventuresAfter === e.adventuresBefore - 1;
  if (e.freeOnly ? !freeSpent : !freeSpent && !paidSpent)
    return failed("no-exactly-one-verified-spend");

  const tileAt = (layout: string): string | null => {
    for (const part of layout.split(",")) {
      const match = /^(\d+):([A-Za-z?]{10})$/.exec(part);
      if (match && Number(match[1]) === e.row) return match[2].charAt(e.column);
    }
    return null;
  };
  const before = tileAt(e.beforeLayout);
  const after = tileAt(e.afterLayout);
  // A castle demolition can return native loot without KoLmafia flipping
  // its cached 'C' to 'c'. This special case requires the exact spend checked
  // above AND native response evidence from this single attempted command.
  // A "Combing square" request-registration line is not sufficient.
  const nativeOutput = e.nativeOutput || "";
  const castleResult =
    /You carefully demolish the sand castle/i.test(nativeOutput) ||
    /You acquire (?:an item:|grain of sand)/i.test(nativeOutput);
  if (before === "C" && after === "C" && castleResult) {
    return {
      verified: true,
      reason: "single-spend-castle-native-result-with-stale-layout",
      spend: freeSpent ? "free" : "paid",
      tileFlipped: false,
    };
  }
  // Some rough-sand responses award grains but leave the entire layout stale.
  // Require actual new inventory inside this one command. If the capture
  // contains request lines, require a single matching one (1-based column).
  if (before === "r" && e.beforeLayout === e.afterLayout) {
    const rows = e.beforeLayout.split(",");
    const distinct = new Set(rows.map((part) => part.split(":")[0]));
    const requests = nativeOutput.match(/Combing square[^\r\n<]*/gi) || [];
    const expected = `Combing square ${e.row},${e.column + 1} (${
      e.expectedMinute
    } minutes down the beach)`;
    const gained = e.sandGained ?? 0;
    if (
      Number.isSafeInteger(gained) &&
      gained > 0 &&
      distinct.size === rows.length &&
      rows.every((part) => /^(?:[1-9]|10):[A-Za-z?]{10}$/.test(part)) &&
      (requests.length === 0 || (requests.length === 1 && requests[0].trim() === expected))
    ) {
      return {
        verified: true,
        reason: "single-spend-rough-sand-inventory-with-stale-layout",
        spend: freeSpent ? "free" : "paid",
        tileFlipped: false,
      };
    }
  }
  if (before === null || after !== "c") return failed("no-target-tile-confirmation");
  return {
    verified: true,
    reason: before === "c" ? "single-spend-already-combed" : "single-spend-tile-flipped",
    spend: freeSpent ? "free" : "paid",
    tileFlipped: before !== "c",
  };
}

// An ambiguous old action is never counted as verified or replayed. Persist
// its abandonment and exclude its entire minute (fallbacks can select a
// different tile at the same minute) for the rest of the current game day.
export const BEACH_RECOVERY_PREF = "don_combo_recovered_actions";
export const BEACH_PENDING_PREF = "don_combo_last_run_unverified_action";

type RecoveryRecord = {
  player: number;
  gameday: number;
  coords: string;
  disposition: "unverified-abandoned";
  recoveredAt: string;
  freeUsed: number;
  adventures: number;
};

export function parsePendingBeachCoords(coords: string): number {
  const match = /^([1-9]\d{0,4}),([1-9]|10),([0-9])$/.exec(coords);
  if (!match || Number(match[1]) > 10000)
    throw new Error("Malformed pending Beach Comb coordinates.");
  return Number(match[1]);
}

function recoveryRecords(raw: string): RecoveryRecord[] {
  if (!raw) return [];
  const records: unknown = JSON.parse(raw);
  if (!Array.isArray(records)) throw new Error("Invalid Beach Comb recovery ledger.");
  for (const record of records) {
    if (
      !record ||
      !Number.isSafeInteger(record.player) ||
      record.player <= 0 ||
      !Number.isSafeInteger(record.gameday) ||
      record.gameday < 0 ||
      typeof record.coords !== "string" ||
      record.disposition !== "unverified-abandoned" ||
      typeof record.recoveredAt !== "string" ||
      !Number.isFinite(Date.parse(record.recoveredAt)) ||
      !Number.isInteger(record.freeUsed) ||
      record.freeUsed < 0 ||
      record.freeUsed > 11 ||
      !Number.isInteger(record.adventures) ||
      record.adventures < 0
    )
      throw new Error("Invalid Beach Comb recovery ledger entry.");
    parsePendingBeachCoords(record.coords);
  }
  return records;
}

export function quarantinedBeachMinutes(raw: string, player: number, gameday: number): Set<number> {
  return new Set(
    recoveryRecords(raw)
      .filter((record) => record.player === player && record.gameday === gameday)
      .map((record) => parsePendingBeachCoords(record.coords)),
  );
}

export function planBeachRecovery(
  raw: string,
  coords: string,
  state: Omit<RecoveryRecord, "coords" | "disposition">,
): string {
  parsePendingBeachCoords(coords);
  const records = recoveryRecords(raw);
  // Idempotent if the process stopped after quarantine but before clearing
  // pending. Never replace or erase the original recovery evidence.
  if (
    records.some(
      (r) => r.player === state.player && r.gameday === state.gameday && r.coords === coords,
    )
  )
    return raw;
  const next = JSON.stringify([
    ...records,
    { ...state, coords, disposition: "unverified-abandoned" },
  ]);
  recoveryRecords(next);
  return next;
}
