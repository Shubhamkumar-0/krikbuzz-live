# Architecture

## Runtime shape

```text
React + Vite browser
  ├─ REST /api/* ───────────────▶ Express ─────────▶ MongoDB
  └─ native JSON WebSocket /ws ─▶ WebSocket hub ──▶ persisted ball replay
                                      ▲
                             demo simulator
```

There is deliberately no cricket-data provider integration. The home page and match centre consume the same synthetic `demo` match, clearly labeled as simulated. This avoids presenting a provider outage, historical data, or a generated score as a real live fixture.

## Main implementation areas

| Area | Responsibility |
|---|---|
| `frontend/src/pages/Home.jsx` | Loads and refreshes the demo match summary. |
| `frontend/src/pages/MatchPage.jsx` | Loads bounded initial state, opens a native WebSocket, tracks sequence order, recovers gaps through REST, and renders scores, player stats, predictions, chat, and Q&A. |
| `backend/src/server.js` | Connects the app to MongoDB, installs routes and the live hub, migrates the old prediction unique index, and starts the simulator. |
| `backend/src/simulator/demoSimulator.js` | Persists delivery data, updates innings, controls prediction windows, computes results, and starts another cycle after a completed match. |
| `backend/src/sockets/socket.js` | Handles `/ws` upgrades, replay from the sequence cursor, event buffering during replay, and raw JSON broadcasts. |
| `backend/src/controllers/matchController.js` | Implements match, delivery, prediction, leaderboard, chat, and grounded Q&A REST behavior. |
| `backend/src/services/ai.js` | Optional AI integration constrained to server-generated factual choices and moderation decisions. |

## Match and sequence model

- `Match` stores one match document (`matchId: "demo"`), its cycle, innings state, overs limit, target, status, and result.
- `Ball` stores deliveries with a unique `{ matchId, seq }` index. The sequence increases across innings and cycles; `cycle` and `innings` scope score/stat calculations.
- A legal ball advances the over. Wides and no-balls add extras without consuming a legal delivery; byes and leg-byes consume a legal delivery. Wickets, batter changes, ends, and bowler rotation are recorded on ball documents.
- The chase ends when the target is reached, ten wickets fall, or the overs limit is exhausted. The result is saved; after a short interval, a new cycle begins without reusing sequence numbers.
- On startup, `ensureDemoMatch()` initializes state and refreshes the current innings from persisted delivery records. It handles legacy first-innings data when moving the old single-innings demo forward.

## Native WebSocket and recovery

The hub attaches to the HTTP server at `/ws`. A client connects with `matchId` and a `since` cursor. Persisted balls after that cursor are streamed in ascending sequence order while broadcasts are buffered; buffered duplicates already replayed are dropped before the socket switches to live mode. Events are JSON objects with a `type` discriminator, not Socket.IO events or framing.

The browser stores only a bounded recent-ball window for display. It uses the REST endpoint with a cursor and optional page limit to fill gaps or catch up. Chat history is separately loaded with a fixed 50-message response, and prediction status is refreshed when the over changes.

## Prediction concurrency and scoring

`PredictionWindow` has a unique key on match, cycle, innings, and over, along with server-authoritative `openedAt` and `closesAt` timestamps (defaulting to a 15-second window via `PREDICTION_WINDOW_MS`). The simulator uses non-overlapping `setTimeout` scheduling to keep each new over paused until its prediction window closes, then atomically locks the window before its first delivery and waits for in-flight reservations to finish. A prediction request reserves an open, unexpired window atomically by incrementing `pending`; window state changes and snapshots on WebSocket connect are broadcast as `predictionWindow` events. A unique `Prediction` key prevents duplicate user submissions within the same cycle/window. Completed-over runs are bucketed and scored, and the leaderboard is filtered to the active cycle.

The database guards duplicate windows and predictions. The simulator's delivery queue and chat rate-limit map are process-local, so this demo should run as one backend instance; distributed multi-instance sequencing and rate limiting are not claimed.

## Grounded AI and moderation

- Delivery facts are saved and broadcast before optional commentary generation. The model may return only an exact server-generated candidate based on the saved delivery; otherwise deterministic factual commentary is used.
- Q&A derives candidate answers from the current cycle/innings' persisted balls, including batter and bowler figures. Unsupported questions receive an explicit unable-to-answer response. If AI is configured, it may choose only the exact grounded answer.
- Chat is locally checked and, when configured, passed to moderation before it is saved/broadcast. Configured moderation failures reject the request with an explicit service error instead of silently accepting it.
- The optional AI integration is not a cricket-data source and does not provide authoritative match facts.

## Verification and limitations

`npm test` runs backend unit and MongoDB integration tests. Integration tests require MongoDB and include native WebSocket replay plus 50 simultaneous clients. `npm run build` runs the frontend production build.

There is no licensed live-feed source in this app; the simulator is synthetic. WebSocket replay covers persisted ball messages, while commentary/chat/leaderboard/match notifications are live-only. Simulator sequencing and chat rate limiting are in-memory and intended for a single backend instance.
