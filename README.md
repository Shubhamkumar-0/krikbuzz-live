# Krikbuzz Live

Krikbuzz Live is a mobile-first live cricket match centre for the Accio Job Round 2 Full Stack Developer challenge. It uses React/Vite, Express, Socket.IO, MongoDB/Mongoose, JWT authentication, and optional Groq/OpenRouter-backed AI.

## Features and requirement status

| Area | Status |
| --- | --- |
| Signup/login, fan/admin roles, bearer JWT auth | Implemented; signup always creates a fan. Simulator control is admin-only on the server. |
| Match feed and score model | Implemented; deliveries are persisted, sequence numbers are unique per match, and score/run-rate calculations use legal balls. |
| Realtime delivery and recovery | Implemented; Socket.IO broadcasts persisted deliveries and replays missed sequences in order. A 50-client integration test is included. |
| Predictions and leaderboard | Implemented and scored for the demo simulator. Real-match predictions stay disabled until verified provider ball-by-ball data is available. |
| Chat and moderation | Implemented; messages are persisted and broadcast per match, limited to five messages per user per ten seconds, and moderated. Recent history is available. Provider outages fail closed with HTTP 503. |
| AI commentary | Implemented; commentary is generated asynchronously for every delivery. Provider output is accepted only if it exactly matches a fact-only candidate; otherwise factual fallback text is used. |
| Ask the Match | Implemented with answers derived from stored delivery data. Optional AI can select only from fact-checked answer strings; unsupported questions receive an explicit refusal. |
| Demo simulator | Implemented for match ID `demo`; the server generates and persists a ball every three seconds. |
| Live, upcoming, and previous provider matches | Implemented as separate home-page sections. Completed provider snapshots are saved for recent results; real scores are never replaced by simulator data. |
| Real match centre | Fixture and result cards open a provider-backed detail page with scorecard when the match and plan support it, plus a real-match chat room. No synthetic balls are generated for provider match IDs. |
| UI and accessibility | Implemented; responsive match centre, consistent forest-green visual system, match cards, loading/error/empty states, keyboard-focus styling, labels, and live status announcements. |

The simulator currently models the first innings of the demo match. Provider scorecards require match coverage and Fantasy API access; provider ball-by-ball data is not currently used, so real-match prediction scoring is deliberately unavailable rather than inferred from synthetic deliveries.

## Frontend screens

The React single-page app uses React Router and a shared header/authentication context:

| Route | Screen | Behavior |
| --- | --- | --- |
| `/` | Cricket feed | Separates provider-reported live matches, today's upcoming fixtures, and saved completed results. Refreshes periodically and presents explicit loading, configuration, empty, and retryable error states. |
| `/live/:id` | Provider match centre | Displays provider score and an available scorecard, with persisted per-match chat and realtime updates. Scored predictions remain disabled until real ball-by-ball data is supported. |
| `/match/:id` | Match centre | Loads match, delivery history, and leaderboard; reconnects to Socket.IO for ordered live commentary, predictions, chat, and Ask the Match. |
| `/login`, `/signup` | Authentication | Signs in or creates a fan account, stores the returned JWT/user in browser local storage, and opens the demo match. |
| `/admin` | Admin controls | Protected in the frontend and server; lets admins manually generate a demo delivery. |

The interface is built from responsive CSS in `frontend/src/styles.css`, with shared app routing in `frontend/src/App.jsx` and page-specific views in `frontend/src/pages/`. `frontend/src/context/AuthContext.jsx` owns the browser session; `frontend/src/services/api.js` attaches the stored bearer token to API requests. Real fixtures and their chat rooms are kept separate from simulated deliveries and demo predictions.

## Requirements

- Node.js 18.17 or newer (Node 20 LTS recommended)
- npm
- MongoDB running locally or a MongoDB Atlas connection string

## Setup

From the repository root:

```powershell
npm install
Copy-Item .env.example .env
```

Edit `.env` and set:

- `MONGODB_URI`: MongoDB connection string used by the application.
- `JWT_SECRET`: a random secret with at least 32 characters; never use the example value in production.
- `CORS_ORIGIN`: the frontend origin (for local development, `http://localhost:5173`).
- `AI_API_KEY`: optional API key for the selected AI provider. Leave blank to use factual commentary fallback and basic keyword moderation.
- `AI_PROVIDER` and `AI_MODEL`: optional provider/model configuration. `AI_PROVIDER` accepts `groq` or `openrouter`.
- `CRICKET_API_KEY`: optional CricketData.org API key for today's real fixtures and provider-reported scores. Without it, the home page explains that the real feed is not configured and does not show demo scores as real.
- `VITE_API_URL`: API origin used by the Vite frontend (normally `http://localhost:5000`).
- `PORT`: backend port (defaults to `5000`).
- `MONGODB_TEST_URI`: optional MongoDB URI for integration tests. If blank, tests use `MONGODB_URI` or the local default and create a separate, uniquely named test database.

Start the frontend and backend:

```powershell
npm run dev
```

Open <http://localhost:5173>. The backend health check is <http://localhost:5000/api/health> and returns exactly `{"status":"ok"}`. MongoDB must be reachable before the backend starts.

## Today's real match data

The home page reads `GET /api/matches/today`, which uses CricketData.org's current-match feed and match-list pages, filtered to the date in India Standard Time. To enable it, obtain a key from [CricketData.org](https://cricketdata.org/member.aspx), set `CRICKET_API_KEY` in the backend `.env`, and restart the backend. Do not put this key in frontend variables or commit it.

Current scores are cached for five minutes and schedule pages for six hours. The schedule lookup examines up to the first 100 provider match-list results. Successful feed refreshes save provider snapshots in MongoDB; `GET /api/matches/provider/previous` supplies the recent completed-results section. Availability, quotas, and ball-by-ball coverage depend on the provider plan. This integration intentionally does not convert provider score snapshots into fake delivery events; the `/match/demo` simulator is separate and labeled as synthetic.

Fixture and previous-result cards open `/live/:id`; old IDs resolve through CricketData.org's `match_info` endpoint. The latest provider details and covered scorecards are saved so completed matches remain viewable during provider outages, without presenting saved data as live. A scorecard is fetched only when CricketData.org marks that fixture as covered and the provider plan permits the Fantasy Scorecard API; otherwise a coverage explanation remains visible. See the provider's [scorecard and ball-by-ball documentation](https://cricketdata.org/how-to-use-fantasy-cricket-api.aspx) for plan limits. Real-match chat is persisted and realtime. Prediction points/leaderboards are demo-only until verified provider ball-by-ball updates are supported.

## Accounts and admin access

There are no hard-coded or seeded login credentials. Create a fan account through `/signup`. To promote a local account to admin for testing, use `mongosh` against the configured database:

```javascript
db.users.updateOne(
  { email: "your-account@example.test" },
  { $set: { role: "admin" } }
)
```

Log out and back in after promotion so the browser receives a token with the updated role. The UI hides admin controls for fans, and the backend independently enforces the admin role for `POST /api/matches/:id/simulate`.

For a manual smoke test, create `fan@example.test` with password `demo-password-123` through signup. Create `admin@example.test` with the same development-only password, promote it with the command above, then sign in again. These are example values only; accounts are not seeded automatically.

## Test and build

Run all backend tests from the repository root:

```powershell
npm test
```

Integration tests require a reachable MongoDB server. They create a uniquely named isolated database and drop only that test database when complete. Tests cover authentication, admin enforcement, score arithmetic, persistent sequences, simulator cadence, prediction locks/scoring/duplicates, chat rate limits/moderation, Ask the Match grounding/refusal, WebSocket recovery, and 50 simultaneous clients. Provider adapter tests use stub responses and verify date filtering, score normalization, unconfigured behavior, and provider errors without making external requests.

Build the production frontend:

```powershell
npm run build
```

## API and architecture

- [API.md](./API.md) documents the required endpoint paths, payloads, response shapes, and Socket.IO event protocol.
- [ARCHITECTURE.md](./ARCHITECTURE.md) documents the frontend routes and live-data lifecycle, component/system diagram, data model, decisions, and scale trade-offs.

## AI usage log

- **Ball commentary:** when `AI_API_KEY` is set, the configured provider chooses from candidate one-line commentary generated solely from the persisted ball fields. Any response not exactly equal to a candidate is discarded. Without a key, the same factual fallback is used. The ball is persisted and broadcast before commentary generation completes.
- **Chat moderation:** a configured provider returns a strict JSON approval decision. Provider failure or invalid output prevents message acceptance with HTTP 503; a small local keyword check also rejects obvious abusive terms with HTTP 422. With no API key, only this local check runs.
- **Ask the Match:** answers are derived directly from stored balls and computed scores. When a key is configured, the model may choose only from exact fact-checked answer strings; all other output is discarded. Unsupported questions are refused before any model call.
- No AI key is required to run or test the application. `CRICKET_API_KEY` is needed only for the real fixture feed; without it, the app still runs and clearly reports that provider data is not configured. AI calls are made only when an AI key is configured; test cases stub provider responses and do not call an external AI service.

## Deployment notes

Deploy `frontend/dist` to a static host and the `backend` workspace to a Node.js host. Configure `MONGODB_URI`, `JWT_SECRET` (at least 32 characters), `CORS_ORIGIN`, and optionally AI and `CRICKET_API_KEY` settings on the backend. Set `VITE_API_URL` to the deployed backend origin at frontend build time, and configure the proxy/host to allow WebSocket upgrades on `/ws`. Run one backend instance for the demo simulator: its sequencing and chat rate-limit state are process-local.

Never commit `.env` or real credentials. `.env.example` contains placeholders only; `.gitignore` excludes local environment files.
