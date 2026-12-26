# Krikbuzz Live

Krikbuzz Live is a full-stack **synthetic cricket match-centre application**. It simulates one India–Australia T20 match and lets fans follow deliveries, see innings/player figures, make over predictions, use moderated chat, and ask questions about stored match events.

> **Important:** this is a simulator, not a real cricket-data service. Scores, outcomes, and player figures are generated from the application's demo roster and simulator. They are not official or live real-world cricket data.

## Project at a glance

| Area | Current implementation |
|---|---|
| Frontend | React 19, Vite, React Router, Axios, Lucide icons, responsive CSS design tokens |
| Backend | Node.js, Express, native WebSocket server (`ws`) |
| Persistence | MongoDB with Mongoose |
| Authentication | Signup/login, bcrypt password hashing, 7-day JWTs, fan/admin roles |
| Live match | A continuously running, two-innings, 20-over synthetic match with ID `demo` |
| Realtime | Raw JSON WebSocket messages at `/ws`, persisted-ball replay and sequence-based recovery |
| Interactive features | Predictions, cycle leaderboard, persisted fan chat, grounded match Q&A |
| Optional AI | Groq or OpenRouter for constrained commentary/Q&A and chat moderation; no AI key is needed to run |
| Cricket data feeds | None; the application does not call a cricket scores/fixtures provider |

## What users can do

- **Matches (`/`)** — see the current synthetic demo match using data from the backend.
- **Live match (`/match/demo`)** — follow the live score, innings state, target/chase details, current-over deliveries, commentary, player figures, predictions, leaderboard, Q&A, and fan chat.
- **Scorecard** — view both innings' totals and the available batter/bowler figures for the current innings. It is a section of the match centre, not a separate full-scorecard API/page.
- **Predictions** — signed-in fans predict runs for the upcoming over.
- **Fan chat** — signed-in fans post moderated messages in the demo match room.
- **Ask the match** — ask supported questions based on deliveries persisted for the current innings.
- **Login/signup (`/login`, `/signup`)** — create an account or sign in.
- **Admin (`/admin`)** — an admin can manually trigger a demo delivery; the simulator also runs automatically.

The desktop navigation links to match-centre sections. Mobile uses a compact bottom navigation. Light/dark theme selection is saved in browser local storage.

There are no standalone profile or forgot-password flows. Account controls currently show the signed-in name and sign-out action. Signup always creates a `fan`; it does not allow users to self-assign the admin role.

## System architecture

```mermaid
flowchart LR
    Browser["React browser app"]
    Home["Home / match centre"]
    REST["REST API<br/>/api/*"]
    WS["Native WebSocket<br/>/ws?matchId=demo&amp;since=N"]
    Express["Express application"]
    Controllers["Match, auth and chat controllers"]
    Simulator["Demo simulator<br/>one process"]
    Mongo[("MongoDB")]
    AI["Optional Groq / OpenRouter"]

    Browser --> Home
    Home --> REST
    Home --> WS
    REST --> Express
    WS --> Express
    Express --> Controllers
    Controllers <--> Mongo
    Simulator --> Mongo
    Simulator --> WS
    Controllers -. optional constrained AI .-> AI
    Simulator -. optional commentary .-> AI
```

### Ball-to-browser flow

```mermaid
sequenceDiagram
    participant Timer as Simulator timer
    participant Window as PredictionWindow
    participant DB as MongoDB
    participant Hub as WebSocket hub
    participant Browser as Match centre
    participant AI as Optional AI service

    loop Every ~3 seconds while the server is running
        Timer->>DB: Read demo match and current innings
        Timer->>Window: Lock the current over's prediction window
        Timer->>Window: Wait for already-reserved predictions
        Timer->>DB: Save Ball with next global sequence number
        Timer->>DB: Update innings totals on Match
        Timer->>Hub: Broadcast raw JSON ball event
        Hub-->>Browser: { type: "ball", seq, ball }
        par Commentary runs after live delivery
            Timer->>AI: Select from server-generated factual lines (if configured)
            AI-->>Timer: Candidate line or fallback
            Timer->>DB: Save commentary
            Timer->>Hub: Broadcast commentary event
        and Over/match lifecycle
            Timer->>DB: Score predictions when an over completes
            Timer->>Hub: Publish leaderboard/match changes when applicable
        end
    end
```

The ball is persisted and broadcast before optional commentary finishes, so AI latency is not on the delivery broadcast path. Only ball events are replayed from storage when a WebSocket reconnects; commentary, chat, leaderboard, and match notifications are live events.

## Match simulator

The simulator in `backend/src/simulator/demoSimulator.js` creates only `matchId: "demo"`:

1. A server timer attempts one delivery approximately every three seconds.
2. Delivery outcomes are generated synthetically, using an injectable random function in tests.
3. Each `Ball` record stores the cycle, innings, global sequence, over/delivery position, runs, extras, legality, wicket details, batter/non-striker/bowler, and strike-rotation facts.
4. `Match` innings totals are updated, then the delivery is broadcast.
5. When an innings ends, the simulator starts the chase with a target. A chase, all-out innings, or overs limit can complete the match.
6. After a completed cycle, the simulator waits briefly, increments the cycle, and starts again. The match ID remains `demo`; ball sequence numbers continue increasing across cycles.

Cricket-specific rules represented by the simulator:

- Wides and no-balls add extras but do not consume a legal ball.
- Byes and leg-byes consume a legal ball.
- Odd completed runs can rotate strike; wickets introduce the next batter.
- Bowling changes are selected by over.
- Scores, run rates, overs, player figures, targets, and prediction results are computed from stored demo deliveries.

The demo roster is predefined in the simulator. Names and figures should be understood as part of a synthetic simulation, not verified real-match statistics.

## Data model

| Model | What it stores | Important uniqueness/index rule |
|---|---|---|
| `User` | Name, normalized email, password hash, role | Email is unique; password is excluded from normal queries |
| `Match` | Demo teams, cycle, innings totals/status, overs limit, target, result | One match document per `matchId` |
| `Ball` | Persisted delivery and player facts | `{ matchId, seq }` is unique; `seq` is global across innings/cycles |
| `Prediction` | User's bucket, window, points, scored state | One per user/match/cycle/innings/over |
| `PredictionWindow` | Open/locked state and pending reservations for an over | One per match/cycle/innings/over |
| `ChatMessage` | User, match, text and timestamp | Match ID is indexed |

`Match` holds the current scoreboard snapshot; `Ball` is the delivery history used for recovery, figures, and Q&A. Player figures are calculated from stored deliveries for the active cycle/innings.

## Realtime protocol and recovery

Connect with the browser's native WebSocket API:

```text
ws://localhost:5000/ws?matchId=demo&since=0
```

Use `wss://` when served over TLS. `matchId` is required; `since` is a non-negative sequence cursor. The server:

1. Streams persisted `Ball` records with `seq > since`, sorted ascending.
2. Buffers events emitted while replay is in progress.
3. Drops ball duplicates already replayed, flushes pending events, then switches the client to live delivery.

Messages are ordinary JSON objects with a `type` field—not Socket.IO packets. Current event types include:

```json
{ "type": "ball", "seq": 42, "ball": { "matchId": "demo", "cycle": 3, "innings": 1 } }
{ "type": "commentary", "seq": 42, "commentary": "..." }
{ "type": "match", "match": { "matchId": "demo", "cycle": 3 } }
{ "type": "chat", "id": "...", "text": "...", "name": "...", "timestamp": "..." }
{ "type": "leaderboard", "leaderboard": [] }
{ "type": "error", "message": "..." }
```

The frontend keeps a bounded recent-delivery list and applies deliveries in sequence order. If it sees a gap, it calls the REST balls endpoint to recover it. The REST endpoint returns all deliveries after `since` unless optional pagination is requested.

## Predictions and leaderboard

- A fan predicts one of `0-5`, `6-10`, or `11+` runs for the upcoming over.
- A unique database key prevents duplicate submissions for the same fan and match-cycle-innings-over.
- The API reserves a window by atomically incrementing `pending`; the simulator locks it before the over starts and waits for those reservations to finish.
- At over completion, all runs including extras are bucketed: exact bucket earns **10 points**, an adjacent bucket **3**, and the remaining bucket **0**.
- The leaderboard is ranked for the active match cycle.

The database lock and unique indexes protect prediction windows/submissions. The simulator's delivery queue is process-local, so running multiple simulator instances is not supported.

## Authentication, chat and admin access

- Signup validates name/email/password and hashes passwords with bcrypt.
- Login returns a JWT valid for seven days. The browser stores the token and user summary in local storage and adds the bearer token to API requests.
- The `authRequired` middleware verifies the JWT and loads the user. Admin-only simulation also checks the persisted `admin` role on the backend.
- Signup ignores any requested role and creates a `fan`. There is no admin promotion/bootstrap API; an administrator must be provisioned by a trusted operator.
- Chat history returns the latest 50 messages. Messages are limited to 500 characters and five posts per user per ten seconds per backend process.
- A local basic moderation check always runs. If an AI key is configured, the message is also sent to the configured moderation provider; provider errors reject the message rather than silently accepting it.

## Grounded Q&A and optional AI

Ask the Match computes supported answers from stored deliveries, including the current score/run rate, last delivery/over, boundaries, top scorer, and named batter/bowler figures. Unsupported questions are explicitly refused instead of guessed.

`AI_API_KEY` is optional:

- Without a key, commentary and supported answers use deterministic backend-generated text. Basic local chat moderation remains active.
- With a key, `AI_PROVIDER` selects Groq or OpenRouter and `AI_MODEL` selects the model. Commentary and Q&A may only choose from exact server-generated factual candidates; invalid output or commentary-provider errors use the factual fallback.
- Chat moderation uses a strict approval response. Provider failures or malformed moderation responses return an error and do not accept the message.
- AI is **not** a cricket-data source and does not supply scores, fixtures, or official player statistics. External AI provider terms, availability, and any usage charges are separate from this app's synthetic cricket feed.

## API and application routes

All REST routes are prefixed with `/api`. Full request/response details are in [API.md](./API.md).

| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/api/health` | Health status | Public |
| `POST` | `/api/auth/signup` | Create a fan account | Public |
| `POST` | `/api/auth/login` | Sign in and receive JWT | Public |
| `GET` | `/api/matches` | List the demo match | Public |
| `GET` | `/api/matches/:id` | Match, current score, latest balls and current-innings figures | Public |
| `GET` | `/api/matches/:id/balls?since=N&limit=N` | Ordered delivery recovery; `limit` is optional (1–1000) | Public |
| `POST` | `/api/matches/:id/predictions` | Submit a prediction | Signed-in fan |
| `GET` | `/api/matches/:id/predictions/me` | Read current user's prediction state | Signed-in fan |
| `GET` | `/api/matches/:id/leaderboard` | Current-cycle leaderboard | Public |
| `GET` | `/api/matches/:id/chat` | Latest 50 messages | Public |
| `POST` | `/api/matches/:id/chat` | Submit moderated chat message | Signed-in fan |
| `POST` | `/api/matches/:id/ask` | Ask a grounded match question | Public |
| `POST` | `/api/matches/:id/simulate` | Generate one demo delivery | Admin |

`/login`, `/signup`, `/admin`, and `/match/:id` are frontend routes. The current match centre is `/match/demo`. A route for a provider/live fixture, forgot password, user profile, or separate full-scorecard page is not implemented.

## Repository structure

```text
.
├── frontend/
│   ├── src/
│   │   ├── components/PhotoCredit.jsx
│   │   ├── context/AuthContext.jsx
│   │   ├── pages/
│   │   │   ├── Home.jsx
│   │   │   ├── MatchPage.jsx
│   │   │   ├── AuthPage.jsx
│   │   │   └── AdminPage.jsx
│   │   ├── services/api.js
│   │   ├── App.jsx
│   │   └── styles.css
│   └── vite.config.js
├── backend/
│   ├── src/
│   │   ├── config/db.js
│   │   ├── controllers/
│   │   ├── middleware/auth.js
│   │   ├── models/
│   │   ├── routes/index.js
│   │   ├── services/ai.js
│   │   ├── simulator/demoSimulator.js
│   │   ├── sockets/socket.js
│   │   ├── utils/scoring.js
│   │   └── server.js
│   └── tests/
├── API.md
├── ARCHITECTURE.md
└── package.json
```

## Local setup

### Requirements

- Node.js 20+ and npm
- MongoDB running locally or a reachable MongoDB URI

### Install and run

From the repository root in PowerShell:

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Make sure MongoDB is available before starting the backend. The root `dev` script starts the backend and Vite frontend together. By default:

- Frontend: `http://localhost:5173`
- Backend REST/WebSocket origin: `http://localhost:5000`
- WebSocket: `ws://localhost:5000/ws?matchId=demo&since=0`

Vite is configured to read the repository-root `.env`; only `VITE_`-prefixed variables are exposed to frontend code. Do not put secrets in a `VITE_` variable.

### Environment variables

| Variable | Purpose | Example/default in `.env.example` |
|---|---|---|
| `MONGODB_URI` | Development/application MongoDB connection | `mongodb://127.0.0.1:27017/krikbuzz` |
| `MONGODB_TEST_URI` | Optional MongoDB URI for integration tests | Empty (tests fall back to `MONGODB_URI`, then local MongoDB) |
| `JWT_SECRET` | Signs and verifies authentication tokens | Replace the example value; production requires at least 32 characters |
| `PORT` | Backend HTTP/WebSocket port | `5000` |
| `CORS_ORIGIN` | Allowed browser origin(s) for API/WebSocket | `http://localhost:5173` |
| `VITE_API_URL` | Frontend's backend base URL | `http://localhost:5000` |
| `AI_PROVIDER` | Optional AI provider: `groq` or `openrouter` | `groq` |
| `AI_API_KEY` | Enables optional AI commentary/Q&A/moderation | Empty (optional) |
| `AI_MODEL` | Model name for the selected provider | `llama-3.1-8b-instant` |

Never commit `.env` or real keys. The example development JWT secret is not suitable for production.

## Tests and production build

From the repository root:

```powershell
npm test
npm run build
```

`npm test` runs the backend Node test suite. MongoDB integration tests create a uniquely named test database, then remove that test database when complete. They cover:

- authentication and admin authorization
- the demo-only match feed and prediction-index migration
- simulator score/player facts, innings/chase/result/cycle behavior
- REST ball-history contract and optional pagination
- prediction reservation, locking, scoring, and duplicate prevention
- chat persistence/moderation and grounded Q&A
- raw WebSocket delivery, replay/recovery, and 50 simultaneous clients

`npm run build` creates the frontend production bundle in `frontend/dist`.

## Deployment and current limitations

- Configure MongoDB, a unique `JWT_SECRET` (at least 32 characters), `CORS_ORIGIN`, and `VITE_API_URL` for the deployment. Build the frontend with the correct backend URL.
- The hosting layer must allow WebSocket upgrades on `/ws`; use `wss://` behind HTTPS.
- Run one backend instance for this demo. Delivery sequencing and chat rate-limit state are process-local; this is not a distributed simulator.
- The one match is synthetic and fixed to `demo`. There is no authorized real-world cricket fixture/live-score feed, no provider-score fallback, and no claim of official player data.
- Only ball events are persisted and replayed over WebSocket. Chat history is loaded separately from REST; commentary/chat/leaderboard/match notifications are live-only.
- The match-centre figures are for the current innings, and the full-scorecard history/export workflow is not implemented.
- Optional AI requires network access and a compatible provider key. Its availability/usage is independent of the cricket simulator.
- The stadium background is the Wikimedia Commons image [ABES Cricket stadium](https://commons.wikimedia.org/wiki/File:ABES_Cricket_stadium.jpg), by Abhask, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/); the UI displays attribution.

## Technical interview walkthrough

> “Krikbuzz Live is a React and Express cricket match-centre demo backed by MongoDB. Since it does not have a verified licensed live cricket feed, the backend simulates one two-innings T20 match and clearly labels it synthetic. Each delivery is stored with a globally increasing sequence number, then broadcast as raw JSON over a native WebSocket. The client reconnects from its last sequence and can use REST to fill gaps. Predictions are protected by per-over database windows and unique indexes; chat and Q&A use persisted match data, with optional AI constrained to server-generated facts.”

For a code walkthrough, start at `frontend/src/App.jsx`, follow `frontend/src/pages/MatchPage.jsx` for the client lifecycle, then trace `backend/src/server.js` → `backend/src/simulator/demoSimulator.js` → `backend/src/sockets/socket.js` and the `Ball`/`Match` models.

## Further documentation

- [API.md](./API.md) — REST endpoints, authentication, request/response shapes, and WebSocket protocol.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — component responsibilities, persistence, recovery, prediction locking, and design limitations.
