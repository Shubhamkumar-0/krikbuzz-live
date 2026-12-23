import test from "node:test";
import assert from "node:assert/strict";
import { getTodaysMatches } from "../src/services/cricketData.js";

test("returns an explicit unconfigured state without requesting or fabricating matches", async () => {
  let requested = false;
  const result = await getTodaysMatches({
    apiKey: "",
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl: async () => { requested = true; }
  });

  assert.equal(requested, false);
  assert.equal(result.configured, false);
  assert.equal(result.date, "2026-12-24");
  assert.deepEqual(result.matches, []);
});

test("normalizes and filters provider fixtures by the Indian match date", async () => {
  const requestedOffsets = [];
  const fetchImpl = async input => {
    const url = new URL(input);
    const offset = Number(url.searchParams.get("offset"));
    requestedOffsets.push(`${url.pathname.split("/").pop()}:${offset}`);

    if (url.pathname.endsWith("/currentMatches")) {
      return Response.json({
        status: "success",
        data: [{
          id: "live-1",
          name: "India vs Australia",
          teams: ["India", "Australia"],
          status: "Match in progress",
          matchStarted: true,
          dateTimeGMT: "2026-12-24T03:00:00",
          score: [{ inning: "India Inning 1", r: 142, w: 3, o: 16.2 }]
        }]
      });
    }

    return Response.json({
      status: "success",
      data: offset === 0 ? [
        {
          id: "live-1",
          name: "India vs Australia",
          teams: ["India", "Australia"],
          status: "Match in progress",
          dateTimeGMT: "2026-12-24T03:00:00"
        },
        {
          id: "today-2",
          teams: ["England", "South Africa"],
          status: "Match not started",
          dateTimeGMT: "2026-12-24T10:00:00"
        },
        {
          id: "yesterday",
          teams: ["Sri Lanka", "Pakistan"],
          status: "Match not started",
          dateTimeGMT: "2026-12-23T10:00:00"
        }
      ] : []
    });
  };

  const result = await getTodaysMatches({
    apiKey: `test-${Date.now()}`,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl
  });

  assert.equal(result.configured, true);
  assert.equal(result.date, "2026-12-24");
  assert.deepEqual(result.matches.map(match => match.id), ["live-1", "today-2"]);
  assert.equal(result.matches[0].isLive, true);
  assert.deepEqual(result.matches[0].score, [{
    inning: "India Inning 1", runs: 142, wickets: 3, overs: 16.2
  }]);
  assert.equal(result.matches[1].isLive, false);
  assert.equal(requestedOffsets.length, 5);
  assert.ok(requestedOffsets.includes("currentMatches:0"));
  assert.ok(requestedOffsets.includes("matches:75"));
});

test("rejects provider errors instead of returning fabricated match data", async () => {
  await assert.rejects(
    getTodaysMatches({
      apiKey: `failure-${Date.now()}`,
      now: new Date("2026-12-24T06:00:00+05:30"),
      fetchImpl: async input => new URL(input).pathname.endsWith("/currentMatches")
        ? Response.json({ status: "failure", reason: "invalid key" })
        : Response.json({ status: "success", data: [] })
    }),
    /invalid response/
  );
});

test("returns current scores with a visible warning when schedule lookup fails", async () => {
  const result = await getTodaysMatches({
    apiKey: `schedule-failure-${Date.now()}`,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl: async input => new URL(input).pathname.endsWith("/currentMatches")
      ? Response.json({
        status: "success",
        data: [{
          id: "live-partial",
          teams: ["India", "Australia"],
          status: "Match in progress",
          dateTimeGMT: "2026-12-24T03:00:00",
          score: []
        }]
      })
      : Response.json({ status: "failure" })
  });

  assert.deepEqual(result.matches.map(match => match.id), ["live-partial"]);
  assert.match(result.warning, /fixture list could not be refreshed/i);
});
