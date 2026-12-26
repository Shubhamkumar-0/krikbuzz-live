import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREDICTION_WINDOW_MS,
  formatPredictionWindow,
  getPredictionWindowMs
} from "../src/utils/predictionWindow.js";

test("getPredictionWindowMs defaults to 15000ms and validates env overrides", () => {
  const previous = process.env.PREDICTION_WINDOW_MS;
  try {
    delete process.env.PREDICTION_WINDOW_MS;
    assert.equal(getPredictionWindowMs(), DEFAULT_PREDICTION_WINDOW_MS);
    assert.equal(getPredictionWindowMs(), 15_000);

    process.env.PREDICTION_WINDOW_MS = "5000";
    assert.equal(getPredictionWindowMs(), 5000);

    process.env.PREDICTION_WINDOW_MS = "0";
    assert.equal(getPredictionWindowMs(), 15_000);

    process.env.PREDICTION_WINDOW_MS = "invalid";
    assert.equal(getPredictionWindowMs(), 15_000);
  } finally {
    if (previous === undefined) delete process.env.PREDICTION_WINDOW_MS;
    else process.env.PREDICTION_WINDOW_MS = previous;
  }
});

test("formatPredictionWindow derives authoritative lock state from server time", () => {
  const serverTime = new Date("2026-12-26T12:00:05.000Z");
  const openWindow = {
    matchId: "demo",
    cycle: 1,
    innings: 1,
    over: 2,
    status: "open",
    openedAt: new Date("2026-12-26T12:00:00.000Z"),
    closesAt: new Date("2026-12-26T12:00:15.000Z")
  };
  assert.deepEqual(formatPredictionWindow(openWindow, { serverTime }), {
    matchId: "demo",
    cycle: 1,
    innings: 1,
    over: 2,
    status: "open",
    openedAt: "2026-12-26T12:00:00.000Z",
    closesAt: "2026-12-26T12:00:15.000Z",
    serverTime: "2026-12-26T12:00:05.000Z",
    locked: false
  });

  const expired = formatPredictionWindow(openWindow, {
    serverTime: new Date("2026-12-26T12:00:15.000Z")
  });
  assert.equal(expired.status, "locked");
  assert.equal(expired.locked, true);

  const missing = formatPredictionWindow(null, { serverTime });
  assert.equal(missing.status, "locked");
  assert.equal(missing.locked, true);
  assert.equal(missing.openedAt, null);
  assert.equal(missing.closesAt, null);
});
