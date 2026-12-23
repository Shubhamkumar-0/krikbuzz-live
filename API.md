# API

## Health

`GET /api/health` -> `{"status":"ok"}`

## Authentication

- `POST /api/auth/signup` body `{name,email,password}`
- `POST /api/auth/login` body `{email,password}`
- Both return `{token,user}`

## Matches

- `GET /api/matches`
- `GET /api/matches/:id`
- `GET /api/matches/:id/balls?since=seq`

## Protected operations

Send `Authorization: Bearer <token>`:

- `POST /api/matches/:id/predictions` -> `{innings,over,bucket}`
- `POST /api/matches/:id/chat` -> `{text}`
- `POST /api/matches/:id/simulate` (admin only)

## Other operations

- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/ask` -> `{question}`

## WebSocket

Connect to `/ws?matchId=demo&since=seq`. Ball events use `{type:"ball",seq,ball}`.
