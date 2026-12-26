import Ball from "../models/Ball.js";
import PredictionWindow from "../models/PredictionWindow.js";

export const DEFAULT_PREDICTION_WINDOW_MS = 15_000;

export function getPredictionWindowMs() {
  const configured = Number(process.env.PREDICTION_WINDOW_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_PREDICTION_WINDOW_MS;
}

export function formatPredictionWindow(windowDoc, { serverTime = new Date() } = {}) {
  const now = serverTime instanceof Date ? serverTime : new Date(serverTime);
  const closesAtDate = windowDoc?.closesAt ? new Date(windowDoc.closesAt) : null;
  const openedAtDate = windowDoc?.openedAt ? new Date(windowDoc.openedAt) : null;
  const locked = !windowDoc ||
    windowDoc.status !== "open" ||
    (closesAtDate !== null && closesAtDate.getTime() <= now.getTime());

  return {
    matchId: windowDoc?.matchId ?? null,
    cycle: windowDoc?.cycle ?? null,
    innings: windowDoc?.innings ?? null,
    over: windowDoc?.over ?? null,
    status: locked ? "locked" : "open",
    openedAt: openedAtDate ? openedAtDate.toISOString() : null,
    closesAt: closesAtDate ? closesAtDate.toISOString() : null,
    serverTime: now.toISOString(),
    locked
  };
}

export function broadcastPredictionWindow(hub, windowDoc, options) {
  if (!hub || !windowDoc) return;
  hub.broadcast(windowDoc.matchId, {
    type: "predictionWindow",
    ...formatPredictionWindow(windowDoc, options)
  });
}

async function upsertPredictionWindow(query, status) {
  const openedAt = status === "open" ? new Date() : null;
  const closesAt = openedAt
    ? new Date(openedAt.getTime() + getPredictionWindowMs())
    : null;
  try {
    const result = await PredictionWindow.findOneAndUpdate(
      query,
      {
        $setOnInsert: {
          status,
          pending: 0,
          openedAt,
          closesAt
        }
      },
      {
        upsert: true,
        new: true,
        includeResultMetadata: true,
        setDefaultsOnInsert: true
      }
    );
    return {
      doc: result.value,
      created: Boolean(result.lastErrorObject && !result.lastErrorObject.updatedExisting)
    };
  } catch (error) {
    if (error.code !== 11000) throw error;
    return {
      doc: await PredictionWindow.findOne(query),
      created: false
    };
  }
}

export async function ensurePredictionWindow(matchId, cycle, innings, over, { hub } = {}) {
  const query = { matchId, cycle, innings, over };
  let doc = await PredictionWindow.findOne(query);
  let changed = false;

  if (!doc) {
    const hasBall = await Ball.exists(query);
    const upserted = await upsertPredictionWindow(query, hasBall ? "locked" : "open");
    doc = upserted.doc;
    changed = upserted.created;
  }

  if (doc && doc.status === "open" && (!doc.openedAt || !doc.closesAt)) {
    const openedAt = new Date();
    const closesAt = new Date(openedAt.getTime() + getPredictionWindowMs());
    const updated = await PredictionWindow.findOneAndUpdate(
      {
        ...query,
        status: "open",
        $or: [{ openedAt: null }, { closesAt: null }]
      },
      { $set: { openedAt, closesAt } },
      { new: true }
    );
    if (updated) {
      doc = updated;
      changed = true;
    } else {
      doc = await PredictionWindow.findOne(query);
    }
  }

  if (changed && doc) broadcastPredictionWindow(hub, doc);
  return doc;
}

export async function openPredictionWindow(matchId, cycle, innings, over, { hub } = {}) {
  const query = { matchId, cycle, innings, over };
  const openedAt = new Date();
  const closesAt = new Date(openedAt.getTime() + getPredictionWindowMs());
  const doc = await PredictionWindow.findOneAndUpdate(
    query,
    {
      $set: {
        status: "open",
        pending: 0,
        openedAt,
        closesAt
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  broadcastPredictionWindow(hub, doc);
  return doc;
}

export async function lockPredictionWindow(
  matchId,
  cycle,
  innings,
  over,
  { hub, waitForPending = false } = {}
) {
  const query = { matchId, cycle, innings, over };
  let doc = await PredictionWindow.findOneAndUpdate(
    { ...query, status: "open" },
    { $set: { status: "locked" } },
    { new: true }
  );

  if (doc) {
    broadcastPredictionWindow(hub, doc);
  } else {
    doc = await PredictionWindow.findOne(query);
    if (!doc) {
      const upserted = await upsertPredictionWindow(query, "locked");
      doc = upserted.doc;
      if (upserted.created && doc) broadcastPredictionWindow(hub, doc);
    }
  }

  if (waitForPending) {
    let latest = await PredictionWindow.findOne(query).lean();
    while (latest?.pending > 0) {
      await new Promise(resolve => setTimeout(resolve, 5));
      latest = await PredictionWindow.findOne(query).lean();
    }
    return latest;
  }

  return doc;
}
