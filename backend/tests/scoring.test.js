import test from "node:test";
import assert from "node:assert/strict";
import { bucketRuns, calculateScore, formatOvers, predictionPoints } from "../src/utils/scoring.js";

test("formats cricket overs from legal deliveries", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(11), "1.5");
});

test("calculates total, wickets, extras and run rate", () => {
  const score = calculateScore([
    { runs: 4, extras: 0, wicket: false, legal: true },
    { runs: 0, extras: 1, wicket: false, legal: false, extraType: "wide" },
    { runs: 1, extras: 0, wicket: true, legal: true }
  ]);
  assert.equal(score.runs, 6);
  assert.equal(score.wickets, 1);
  assert.equal(score.extras, 1);
  assert.equal(score.legalBalls, 2);
  assert.equal(score.overs, "0.2");
  assert.equal(score.runRate, "18.00");
});

test("scores exact and adjacent prediction buckets", () => {
  assert.equal(predictionPoints("6-10", "6-10"), 10);
  assert.equal(predictionPoints("0-5", "6-10"), 3);
  assert.equal(predictionPoints("11+", "6-10"), 3);
  assert.equal(predictionPoints("0-5", "11+"), 0);
});

test("assigns run totals to the required prediction buckets", () => {
  assert.equal(bucketRuns(5), "0-5");
  assert.equal(bucketRuns(6), "6-10");
  assert.equal(bucketRuns(10), "6-10");
  assert.equal(bucketRuns(11), "11+");
});
