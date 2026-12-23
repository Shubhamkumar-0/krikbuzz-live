# Krikbuzz Live

A real-time cricket match centre built with React, Vite, Node.js, Socket.IO, and MongoDB.

## Features

- Always-running demo match (`matchId: demo`)
- Live score, run rate, wickets, extras and ball-by-ball commentary
- WebSocket updates with missed-ball recovery
- JWT authentication and fan/admin authorization
- Over predictions and live leaderboard
- Match-specific chat with rate limiting and moderation
- Grounded Ask the Match answers
- Configurable Groq/OpenRouter AI provider

## Setup

1. Install Node.js 18+ and MongoDB.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `MONGODB_URI`, `JWT_SECRET`, and optionally AI values.
4. Start: `npm run dev`.
5. Open `http://localhost:5173`.

MongoDB must be available for persistence and real match operations.

## Demo account

Sign up through the UI. To create an admin, set the user's `role` to `admin` directly in MongoDB or seed an admin through a database shell. Admin routes also require a valid JWT.

## Tests

`npm test`

## Deployment

- Frontend: build with `npm run build --workspace frontend` and deploy `frontend/dist` to Vercel.
- Backend: deploy `backend` to Render with `npm start`; set the environment variables.
- Database: MongoDB Atlas.
