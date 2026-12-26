# Krikbuzz Live

<div align="center">

[![Live Website](https://img.shields.io/badge/Live_Website-Open_App-087f83?style=for-the-badge&logo=render&logoColor=white)](https://krikbuzz-frontend-zwye.onrender.com)
[![Backend](https://img.shields.io/badge/Backend-Health_Check-2563eb?style=for-the-badge&logo=render&logoColor=white)](https://krikbuzz-live-vi9q.onrender.com/api/health)
[![API Docs](https://img.shields.io/badge/API-Documentation-475569?style=for-the-badge&logo=readthedocs&logoColor=white)](./API.md)
[![GitHub](https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Shubhamkumar-0/krikbuzz-live)

</div>

Krikbuzz Live is a full-stack cricket match centre for a simulated India vs Australia T20 match. It shows live scores, every ball, player figures, over predictions, fan chat, and match questions.

> **Important:** This project does not use a real cricket feed. Its scores and players are created by a synthetic match simulator for demonstration.

## Table of Contents

- [Live Links](#live-links)
- [What You Can Do](#what-you-can-do)
- [Tools Used](#tools-used)
- [How It Works](#how-it-works)
- [Screenshots](#screenshots)
- [Main Features](#main-features)
- [Database](#database)
- [Project Files](#project-files)
- [Run It Locally](#run-it-locally)
- [Environment Variables](#environment-variables)
- [API Endpoints](#api-endpoints)
- [Testing](#testing)
- [Deployment](#deployment)
- [Things to Know](#things-to-know)
- [Developer](#developer)

## Live Links

| Service | Link |
|---|---|
| Live website | [krikbuzz-frontend-zwye.onrender.com](https://krikbuzz-frontend-zwye.onrender.com) |
| Backend | [krikbuzz-live-vi9q.onrender.com](https://krikbuzz-live-vi9q.onrender.com) |
| Health check | [API health](https://krikbuzz-live-vi9q.onrender.com/api/health) |
| Demo match | [Demo match API](https://krikbuzz-live-vi9q.onrender.com/api/matches/demo) |
| GitHub repository | [Shubhamkumar-0/krikbuzz-live](https://github.com/Shubhamkumar-0/krikbuzz-live) |

## What You Can Do

- Follow the match delivery by delivery
- View the score, overs, run rate, wickets, and extras
- Check batter and bowler figures
- Predict runs for the next over after signing in
- See the prediction leaderboard
- Join moderated fan chat
- Ask simple questions about the current match
- Switch between light and dark mode
- Use the admin panel if you have an admin account

## Tools Used

| Frontend | Backend | Database and Deployment |
|---|---|---|
| React 19 | Node.js | MongoDB Atlas |
| Vite | Express | Render Static Site |
| React Router | Native WebSocket (`ws`) | Render Web Service |
| Axios | Mongoose | Optional Groq or OpenRouter AI |
| Lucide icons | bcrypt and JWT | |

## How It Works

```mermaid
flowchart LR
    A[React Website] --> B[Express REST API]
    A <-->|Live WebSocket| C[WebSocket Server]
    C --> D[(MongoDB)]
    B --> D
    E[Match Simulator] --> D
    E --> C
```

Simple flow:

1. The simulator creates a cricket ball every few seconds.
2. The backend saves the ball in MongoDB.
3. The WebSocket sends the new ball to open browsers.
4. React updates the score and match centre immediately.
5. If a browser disconnects, it reconnects using the last ball number it received.
6. Before every new over, delivery generation pauses for a server-controlled 15-second prediction window.

For a detailed technical explanation, read [ARCHITECTURE.md](./ARCHITECTURE.md).

## Screenshots

### Home Page

![Krikbuzz Live home page](./docs/screenshots/home-desktop.png)

### Live Match Centre

![Krikbuzz Live match centre](./docs/screenshots/match-centre-desktop.png)

## Main Features

### Live match

- One synthetic India vs Australia T20 match
- Live score and innings status
- One ball every approximately three seconds
- Two innings, 20 overs, target chase, and result
- Automatic start of a new match cycle after a completed match

### Scorecard

- Runs, wickets, extras, overs, and run rate
- Current batter and bowler figures
- Recent deliveries and over information (legal ball numbers stay within `.1`–`.6`; wides and no-balls add runs/extras without incrementing the legal ball count)
- Boundaries and strike rate

### Predictions

Signed-in users can choose:

| Option | Runs |
|---|---|
| `0-5` | 0 to 5 runs |
| `6-10` | 6 to 10 runs |
| `11+` | 11 or more runs |

An exact prediction gets 10 points. An adjacent prediction bucket gets 3 points. A prediction in the remaining bucket gets 0 points.

Each prediction window stays open for 15 seconds before a new over begins, with a server-controlled countdown synced over WebSocket. Signed-in users can also view their **Your predictions** history for the current cycle, including their pick, actual over runs/bucket, status (`Exact`, `Close`, `Miss`, or `Pending`), points earned, and total points.

### Fan chat

- Login is required to send messages
- Messages can contain up to 500 characters
- Five messages are allowed per user in 10 seconds
- A basic moderation check always runs
- AI moderation is optional

### Ask the Match

The app can answer supported questions using saved match data, such as:

- "What is the score?"
- "What is the run rate?"
- "Who is the top scorer?"
- "How many runs in the last over?"

If it does not have enough verified match data, it says it cannot answer instead of guessing.

## Database

The project uses MongoDB with Mongoose.

| Collection | Stores |
|---|---|
| `User` | Name, email, password hash, and role |
| `Match` | Teams, innings, cycle, target, and match result |
| `Ball` | Every delivery and cricket event |
| `Prediction` | User prediction, points, and settled result |
| `PredictionWindow` | Open or locked prediction state |
| `ChatMessage` | Fan chat text and sender |

## Project Files

```text
krikbuzz-live/
├── frontend/
│   ├── src/pages/       React pages
│   ├── src/context/     Login state
│   ├── src/services/    API requests
│   └── src/styles.css   Website styling
├── backend/
│   ├── src/controllers/ REST logic
│   ├── src/models/      MongoDB models
│   ├── src/simulator/   Match simulator
│   ├── src/sockets/     WebSocket server
│   ├── src/services/    Optional AI integration
│   └── tests/           Unit and integration tests
├── docs/screenshots/    README images
├── API.md               API documentation
├── ARCHITECTURE.md      Technical architecture
├── render.yaml          Render deployment setup
└── package.json         npm workspaces and scripts
```

## Run It Locally

### Requirements

- Node.js 20 or newer
- npm
- MongoDB running locally or a MongoDB connection URL

### Steps

```powershell
git clone https://github.com/Shubhamkumar-0/krikbuzz-live.git
cd krikbuzz-live
npm install
Copy-Item .env.example .env
npm run dev
```

Open:

| Page | Address |
|---|---|
| Website | `http://localhost:5173` |
| Backend | `http://localhost:5000` |
| Health check | `http://localhost:5000/api/health` |
| WebSocket | `ws://localhost:5000/ws?matchId=demo&since=0` |

## Environment Variables

Create values in `.env`, but never share real passwords or API keys in GitHub.

| Name | Use | Example placeholder |
|---|---|---|
| `MONGODB_URI` | Main database connection | `mongodb+srv://<username>:<password>@<cluster>/<database>` |
| `MONGODB_TEST_URI` | Optional test database | `mongodb+srv://<username>:<password>@<cluster>/<test-database>` |
| `JWT_SECRET` | Signs login sessions; use 32 or more characters | `<long-random-secret>` |
| `PORT` | Backend port | `5000` |
| `CORS_ORIGIN` | Allowed website address | `http://localhost:5173` |
| `VITE_API_URL` | Frontend backend address | `http://localhost:5000` |
| `PREDICTION_WINDOW_MS` | Prediction window duration before each new over | `15000` |
| `NODE_ENV` | Production mode | `production` |
| `AI_PROVIDER` | Optional AI provider | `groq` or `openrouter` |
| `AI_API_KEY` | Optional provider key | `<provider-api-key>` |
| `AI_MODEL` | Optional AI model | `<model-name>` |

Do not put secrets inside `VITE_*` variables because Vite exposes those values to the browser.

## API Endpoints

All API paths begin with `/api`.

| Method | Path | What it does | Access |
|---|---|---|---|
| `GET` | `/api/health` | Check that the backend is running | Public |
| `POST` | `/api/auth/signup` | Create a fan account | Public |
| `POST` | `/api/auth/login` | Login and receive a JWT | Public |
| `GET` | `/api/matches` | Get the demo match | Public |
| `GET` | `/api/matches/:id` | Get score and player figures | Public |
| `GET` | `/api/matches/:id/balls` | Get saved deliveries | Public |
| `POST` | `/api/matches/:id/predictions` | Submit a prediction | Signed-in fan |
| `GET` | `/api/matches/:id/predictions/me` | Check your prediction | Signed-in fan |
| `GET` | `/api/matches/:id/leaderboard` | Get current-cycle ranking | Public |
| `GET` | `/api/matches/:id/chat` | Read recent chat | Public |
| `POST` | `/api/matches/:id/chat` | Send chat | Signed-in fan |
| `POST` | `/api/matches/:id/ask` | Ask a match question | Public |
| `POST` | `/api/matches/:id/simulate` | Create one delivery | Admin |

Full request and response details are in [API.md](./API.md).

## Testing

Run all tests:

```powershell
npm test
```

Create a production frontend build:

```powershell
npm run build
```

The test suite covers authentication, match simulation, score calculations, legal ball numbering, prediction windows, prediction history, chat, Q&A, REST delivery history, WebSocket replay, prediction-window WebSocket sync, and multiple WebSocket clients. MongoDB integration tests need a test MongoDB database.

The existing suite was verified with 26 passing tests.

## Deployment

The frontend and backend are deployed separately on Render, backed by **MongoDB Atlas**.

**Backend — Render Web Service**

- Build Command: `npm ci`
- Start Command: `npm run start --workspace backend`
- Health Check Path: `/api/health`
- Serves the REST API and native WebSocket

**Frontend — Render Static Site**

- Build Command: `npm ci --include=dev && npm run build`
- Publish Directory: `frontend/dist`
- Rewrite Rule: `/*` → `/index.html` (Rewrite)

**Database — MongoDB Atlas**

The existing [render.yaml](./render.yaml) defines only a backend web service, not the separate frontend static site.

Set environment variables on the matching service:

- **Backend:** `MONGODB_URI`, `JWT_SECRET`, `NODE_ENV`, `CORS_ORIGIN`, and optionally `PREDICTION_WINDOW_MS` (defaults to `15000`). Add `AI_PROVIDER`, `AI_API_KEY`, and `AI_MODEL` only if you want optional AI features.
- **Frontend:** `VITE_API_URL` (set to the backend URL).

> The Render free backend may sleep when inactive. It can take extra time to respond after the first request following inactivity.

## Things to Know

- The cricket data is synthetic, not official live cricket.
- AI is optional. Without it, the app uses deterministic fallback text.
- The simulator should run on only one backend instance.
- Delivery sequencing and chat rate limiting are process-local.
- Only ball events are replayed after WebSocket reconnection; the server also sends the current prediction window snapshot on connect, and the client refreshes match, prediction, leaderboard, and chat state on reconnect.
- A separate historical scorecard and real cricket fixture feed are not implemented.
- An admin cannot be created through public signup.

## Developer

Built and maintained by [Shubham Kumar](https://github.com/Shubhamkumar-0).

### Contribute

1. Fork the repository
2. Create a feature branch
3. Make a clear change
4. Run `npm test`
5. Run `npm run build`
6. Open a pull request

Do not commit `.env` files, database passwords, JWT secrets, or API keys.
