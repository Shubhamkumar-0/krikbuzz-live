import test from "node:test";
import assert from "node:assert/strict";
import { getLiveMatchDetails, getTodaysMatches } from "../src/services/cricketData.js";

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
          fantasyEnabled: true,
          dateTimeGMT: "2026-12-24T03:00:00"
        },
        {
          id: "today-2",
          teams: ["England", "South Africa"],
          status: "Match not started",
          fantasyEnabled: false,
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
  assert.equal(result.matches[0].fantasyEnabled, true);
  assert.equal(result.matches[1].isLive, false);
  assert.equal(result.matches[1].fantasyEnabled, false);
  assert.equal(requestedOffsets.length, 2);
  assert.ok(requestedOffsets.includes("currentMatches:0"));
  assert.ok(requestedOffsets.includes("matches:0"));
});

test("loads provider scorecards only for fixtures with scorecard coverage", async () => {
  const requested = [];
  const fetchImpl = async input => {
    const url = new URL(input);
    const endpoint = url.pathname.split("/").pop();
    requested.push(endpoint);
    if (endpoint === "currentMatches") {
      return Response.json({
        status: "success",
        data: [{
          id: "scorecard-live",
          name: "India vs Australia",
          teams: ["India", "Australia"],
          status: "Match in progress",
          matchStarted: true,
          fantasyEnabled: true,
          dateTimeGMT: "2026-12-24T03:00:00",
          score: [{ inning: "India Inning 1", r: 142, w: 3, o: 16.2 }]
        }]
      });
    }
    if (endpoint === "matches") return Response.json({ status: "success", data: [] });
    assert.equal(endpoint, "match_scorecard");
    assert.equal(url.searchParams.get("id"), "scorecard-live");
    return Response.json({
      status: "success",
      data: { scorecard: [{ inning: "India Inning 1", batting: [], bowling: [] }] }
    });
  };

  const details = await getLiveMatchDetails("scorecard-live", {
    apiKey: `scorecard-${Date.now()}`,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl
  });

  assert.equal(details.scorecardAvailable, true);
  assert.equal(details.scorecard[0].inning, "India Inning 1");
  assert.equal(details.predictionAvailable, false);
  assert.equal(requested.filter(endpoint => endpoint === "match_scorecard").length, 1);
});

test("resolves provider match IDs after they leave today's fixture list", async () => {
  const requested = [];
  const matchId = "archived-provider-match";
  const details = await getLiveMatchDetails(matchId, {
    apiKey: `match-info-${Date.now()}`,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl: async input => {
      const url = new URL(input);
      const endpoint = url.pathname.split("/").pop();
      requested.push(endpoint);
      if (endpoint === "currentMatches" || endpoint === "matches") {
        return Response.json({ status: "success", data: [] });
      }
      assert.equal(endpoint, "match_info");
      assert.equal(url.searchParams.get("id"), matchId);
      return Response.json({
        status: "success",
        data: {
          id: matchId,
          name: "Thailand vs Uzbekistan",
          teams: ["Thailand", "Uzbekistan"],
          status: "Match in progress",
          dateTimeGMT: "2026-12-23T10:00:00",
          score: [{ inning: "Thailand Inning 1", r: 145, w: 4, o: 18.2 }]
        }
      });
    }
  });

  assert.equal(details.id, matchId);
  assert.equal(details.isLive, true);
  assert.deepEqual(details.score, [{
    inning: "Thailand Inning 1", runs: 145, wickets: 4, overs: 18.2
  }]);
  assert.ok(requested.includes("match_info"));
});

test("does not request an uncovered scorecard and keeps real-match predictions disabled", async () => {
  const requested = [];
  const fetchImpl = async input => {
    const endpoint = new URL(input).pathname.split("/").pop();
    requested.push(endpoint);
    if (endpoint === "currentMatches") {
      return Response.json({
        status: "success",
        data: [{
          id: "basic-live",
          teams: ["India", "Australia"],
          status: "Match in progress",
          matchStarted: true,
          fantasyEnabled: false,
          dateTimeGMT: "2026-12-24T03:00:00",
          score: []
        }]
      });
    }
    return Response.json({ status: "success", data: [] });
  };

  const details = await getLiveMatchDetails("basic-live", {
    apiKey: `basic-${Date.now()}`,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl
  });

  assert.equal(details.scorecardAvailable, false);
  assert.match(details.scorecardMessage, /not available for this match/i);
  assert.equal(details.predictionAvailable, false);
  assert.equal(requested.includes("match_scorecard"), false);
});

test("rejects provider errors instead of returning fabricated match data", async () => {
  const apiKey = `failure-${Date.now()}`;
  await assert.rejects(getTodaysMatches({
    apiKey,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl: async input => new URL(input).pathname.endsWith("/currentMatches")
      ? Response.json({ status: "failure", reason: `invalid key ${apiKey}` })
      : Response.json({ status: "success", data: [] })
  }), error => {
    assert.match(error.message, /invalid response: invalid key \[redacted\]/);
    assert.doesNotMatch(error.message, new RegExp(apiKey));
    return true;
  });
});

test("backs off current-feed provider failures instead of retrying on every request", async () => {
  const apiKey = `blocked-${Date.now()}`;
  let requestCount = 0;
  const options = {
    apiKey,
    now: new Date("2026-12-24T06:00:00+05:30"),
    fetchImpl: async () => {
      requestCount += 1;
      return Response.json({ status: "failure", reason: "Blocked for 15 minutes" });
    }
  };

  await assert.rejects(getTodaysMatches(options), /Blocked for 15 minutes/);
  const requestsAfterFirstCall = requestCount;
  await assert.rejects(getTodaysMatches(options), /Blocked for 15 minutes/);

  assert.equal(requestCount, requestsAfterFirstCall);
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
