const API_BASE = "https://api.cricapi.com/v1";
const CURRENT_TTL_MS = 5 * 60 * 1000;
const SCHEDULE_TTL_MS = 6 * 60 * 60 * 1000;
const PROVIDER_ERROR_TTL_MS = 15 * 60 * 1000;
const MATCH_DETAIL_TTL_MS = 5 * 60 * 1000;
const SCHEDULE_OFFSETS = [0, 25, 50, 75];

let currentCache;
let scheduleCache;
const matchDetailCache = new Map();

function indiaDate(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function matchDate(match) {
  if (match.dateTimeGMT) {
    const dateTime = String(match.dateTimeGMT);
    const normalized = /(?:Z|[+-]\d\d:\d\d)$/i.test(dateTime) ? dateTime : `${dateTime}Z`;
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) return indiaDate(parsed);
  }
  return typeof match.date === "string" ? match.date.slice(0, 10) : null;
}

export function isCompletedMatchStatus(status) {
  return /\b(?:won|draw|tied|tie|abandoned|cancelled|completed|ended|finished|result)\b/i.test(String(status || ""));
}

function cached(kind, apiKey, ttl, loader) {
  const cache = kind === "current" ? currentCache : scheduleCache;
  if (cache?.apiKey === apiKey && cache.expiresAt > Date.now()) return cache.value;
  const entry = { apiKey, expiresAt: Date.now() + ttl, value: null };
  entry.value = loader().then(data => {
    entry.value = data;
    const cacheTtl = kind === "schedule" && data.warning ? PROVIDER_ERROR_TTL_MS : ttl;
    entry.expiresAt = Date.now() + cacheTtl;
    return data;
  }).catch(error => {
    if (kind === "current" && currentCache === entry) entry.expiresAt = Date.now() + PROVIDER_ERROR_TTL_MS;
    if (kind === "schedule" && scheduleCache === entry) entry.expiresAt = Date.now() + PROVIDER_ERROR_TTL_MS;
    throw error;
  });
  if (kind === "current") currentCache = entry;
  else scheduleCache = entry;
  return entry.value;
}

async function fetchProviderData(endpoint, apiKey, params, fetchImpl) {
  const url = new URL(`${API_BASE}/${endpoint}`);
  url.searchParams.set("apikey", apiKey);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Cricket data provider returned HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.status !== "success" || !payload.data || typeof payload.data !== "object") {
    const providerReason = [payload.reason, payload.message, payload.error]
      .find(value => typeof value === "string" && value.trim());
    const safeReason = providerReason?.replaceAll(apiKey, "[redacted]").slice(0, 200);
    throw new Error(`Cricket data provider returned an invalid response${safeReason ? `: ${safeReason}` : ""}`);
  }
  return payload.data;
}

async function fetchEndpoint(endpoint, apiKey, offset, fetchImpl) {
  const data = await fetchProviderData(endpoint, apiKey, { offset }, fetchImpl);
  if (!Array.isArray(data)) throw new Error("Cricket data provider returned an invalid response");
  return data;
}

function isLiveMatch(match, fromCurrentMatches) {
  if (match.matchEnded) return false;
  const status = String(match.status || "").toLowerCase();
  if (isCompletedMatchStatus(status)) return false;
  if (match.matchStarted === true) return true;
  if (/\b(?:in progress|live|innings break|stumps)\b/.test(status)) return true;
  return fromCurrentMatches && !/\b(?:not started|upcoming|scheduled|toss|starts at)\b/.test(status);
}

function normalizeMatch(match, fromCurrentMatches) {
  const teams = Array.isArray(match.teams) ? match.teams.filter(team => typeof team === "string") : [];
  const scoreValue = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  return {
    id: String(match.id),
    name: String(match.name || teams.join(" vs ") || "Cricket match"),
    teams,
    matchType: match.matchType || null,
    status: match.status || (match.matchEnded ? "Completed" : "Scheduled"),
    isLive: isLiveMatch(match, fromCurrentMatches),
    venue: match.venue || null,
    date: matchDate(match),
    dateTimeGMT: match.dateTimeGMT || null,
    fantasyEnabled: match.fantasyEnabled === true,
    score: Array.isArray(match.score) ? match.score.map(innings => ({
      inning: innings.inning || null,
      runs: scoreValue(innings.r),
      wickets: scoreValue(innings.w),
      overs: scoreValue(innings.o)
    })) : []
  };
}

export async function getLiveMatchDetails(id, { apiKey = process.env.CRICKET_API_KEY, now = new Date(), fetchImpl = fetch } = {}) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return null;

  const cacheKey = `${key}:${id}`;
  const cachedDetails = matchDetailCache.get(cacheKey);
  if (cachedDetails?.expiresAt > Date.now()) return cachedDetails.value;

  const feed = await getTodaysMatches({ apiKey: key, now, fetchImpl });
  if (!feed.configured) return null;
  let match = feed.matches.find(item => item.id === id);
  if (!match) {
    const data = await fetchProviderData("match_info", key, { offset: 0, id }, fetchImpl);
    if (Array.isArray(data)) throw new Error("Cricket data provider returned invalid match details");
    if (data.id && String(data.id) !== id) return null;
    match = normalizeMatch({ ...data, id: data.id || id }, false);
  }
  if (!match) return null;

  const details = {
    ...match,
    updatedAt: feed.updatedAt || new Date().toISOString(),
    scorecard: [],
    scorecardAvailable: false,
    scorecardMessage: match.fantasyEnabled
      ? "The detailed scorecard is not available right now."
      : "Detailed scorecards are not available for this match on the current provider plan.",
    predictionAvailable: false,
    predictionMessage: "Predictions and points are disabled until verified provider ball-by-ball data is available."
  };

  if (match.fantasyEnabled) {
    try {
      const data = await fetchProviderData("match_scorecard", key, { offset: 0, id }, fetchImpl);
      if (!Array.isArray(data.scorecard)) throw new Error("The provider did not return a scorecard for this match.");
      details.scorecard = data.scorecard;
      details.scorecardAvailable = data.scorecard.length > 0;
      details.scorecardMessage = data.scorecard.length > 0
        ? ""
        : "The provider has not published innings scorecard data yet.";
    } catch (error) {
      console.error(`Scorecard lookup failed for provider match ${id}:`, error.message);
      details.scorecardMessage = "The provider could not supply this match's detailed scorecard. Check scorecard access in your provider plan.";
    }
  }

  if (matchDetailCache.size > 100) {
    const oldestKey = matchDetailCache.keys().next().value;
    if (oldestKey) matchDetailCache.delete(oldestKey);
  }
  matchDetailCache.set(cacheKey, { value: details, expiresAt: Date.now() + MATCH_DETAIL_TTL_MS });
  return details;
}

export async function getTodaysMatches({ apiKey = process.env.CRICKET_API_KEY, now = new Date(), fetchImpl = fetch } = {}) {
  const date = indiaDate(now);
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return { configured: false, source: "CricketData.org", date, matches: [] };

  const [currentResult, scheduleResult] = await Promise.allSettled([
    cached("current", key, CURRENT_TTL_MS, async () => ({
      matches: await fetchEndpoint("currentMatches", key, 0, fetchImpl),
      updatedAt: new Date().toISOString()
    })),
    cached("schedule", key, SCHEDULE_TTL_MS, async () => {
      try {
        const matches = [];
        for (const offset of SCHEDULE_OFFSETS) {
          const page = await fetchEndpoint("matches", key, offset, fetchImpl);
          matches.push(...page);
          if (page.length < 25) break;
        }
        return { matches };
      } catch (error) {
        console.error("Cricket schedule lookup failed:", error.message);
        return { matches: [], warning: true };
      }
    })
  ]);
  if (currentResult.status === "rejected") throw currentResult.reason;
  const currentSnapshot = currentResult.value;
  const scheduleSnapshot = scheduleResult.status === "fulfilled" ? scheduleResult.value : null;
  const scheduledMatches = scheduleSnapshot?.matches || [];
  const warning = scheduleResult.status === "rejected" || scheduleSnapshot?.warning
    ? "Today's fixture list could not be refreshed; showing current matches only."
    : undefined;

  const byId = new Map();
  for (const match of scheduledMatches) {
    if (match?.id) byId.set(String(match.id), { match, fromCurrentMatches: false });
  }
  for (const match of currentSnapshot.matches) {
    if (match?.id) {
      const id = String(match.id);
      const scheduledMatch = byId.get(id)?.match || {};
      byId.set(id, { match: { ...scheduledMatch, ...match }, fromCurrentMatches: true });
    }
  }

  const matches = [...byId.values()]
    .map(({ match, fromCurrentMatches }) => normalizeMatch(match, fromCurrentMatches))
    .filter(match => match.date === date)
    .sort((left, right) => Number(right.isLive) - Number(left.isLive) ||
      String(left.dateTimeGMT || "").localeCompare(String(right.dateTimeGMT || "")));

  return {
    configured: true,
    source: "CricketData.org",
    date,
    updatedAt: currentSnapshot.updatedAt,
    matches,
    ...(warning ? { warning } : {})
  };
}
