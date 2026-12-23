# Krikbuzz Live Architecture

```text
React/Vite frontend
   | REST /api/*          | Socket.IO /ws
Express API ---------------- Socket.IO server
   |                            |
Mongoose models             room match:<id>
   |                            |
MongoDB  <---- simulator ----  missed-ball recovery
```

## Database

MongoDB stores users, matches, every persisted ball, predictions, and chat messages. A unique `{matchId, seq}` index prevents duplicate balls.

## API flow

REST controllers authenticate requests, validate inputs, read/write Mongoose models, and return JSON. Authentication uses bcrypt password hashes and signed JWT bearer tokens.

## WebSocket architecture

Clients connect to `/ws` with `matchId` and `since` query parameters. They join a match room. On reconnect, the server queries MongoDB for all balls with a higher sequence and emits them before subsequent live events.

## Simulator

The demo process initializes `matchId=demo` once and runs a persistent 3-second interval independent of browser sessions. The service adds exactly one unique sequence per generated ball and recalculates score totals from persisted deliveries.

## AI

AI calls are provider-configurable and server-only. Ball commentary degrades to deterministic fallback commentary. Moderation defaults to allow when provider failure occurs, but a basic blocked-word fallback is applied.

## Scaling

For multiple backend instances, use a Socket.IO Redis adapter and Redis-backed lock/rate-limit state. MongoDB indexes, pagination, and a shared simulator lock should be used to guarantee one simulator process. Horizontal API scaling requires sticky sessions or an adapter.
