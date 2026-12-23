# API Contract

Base URL for local development: `http://localhost:5000`. JSON request bodies use `Content-Type: application/json`.

## Health

`GET /api/health`

Response (`200`):

```json
{"status":"ok"}
```

## Authentication

### Signup

`POST /api/auth/signup`

```json
{"name":"Fan Name","email":"fan@example.test","password":"password123"}
```

Response (`201`):

```json
{"token":"<jwt>","user":{"id":"<id>","name":"Fan Name","email":"fan@example.test","role":"fan"}}
```

Signup always creates a `fan`; the client cannot assign itself the `admin` role.

### Login

`POST /api/auth/login`

```json
{"email":"fan@example.test","password":"password123"}
```

Response (`200`) has the same `{token,user}` shape as signup. Use the token as:

```http
Authorization: Bearer <jwt>
```

Invalid credentials return `401`. Duplicate signup returns `409`.

## Matches and deliveries

### List matches

`GET /api/matches`

Returns an array of stored match documents.

### Match detail

`GET /api/matches/:id`

Supporting route used by the current match UI. Returns match fields plus `score` (runs, wickets, legalBalls, extras, overs, runRate) and up to 12 `recentBalls`.

### Balls since sequence

`GET /api/matches/:id/balls?since=:seq`

`since` is an exclusive, non-negative integer cursor. Returns ascending sequence order:

```json
{"balls":[{"matchId":"demo","innings":1,"seq":1,"over":1,"ball":1,"runs":4,"extras":0,"extraType":"none","wicket":false,"legal":true,"commentary":"4 runs from the delivery."}]}
```

At most 1,000 records are returned per request. For additional pages, pass the last returned `seq` as the next `since` value. `since` defaults to `0`.

## Predictions and leaderboard

### Submit a prediction

`POST /api/matches/:id/predictions` (bearer token required)

```json
{"innings":1,"over":1,"bucket":"0-5"}
```

Allowed buckets: `0-5`, `6-10`, and `11+`. Response (`201`):

```json
{"innings":1,"over":1,"bucket":"0-5"}
```

The authenticated user may submit once for the upcoming over. Duplicate prediction returns `409`; closed or locked over returns `423`.

### Leaderboard

`GET /api/matches/:id/leaderboard`

Returns up to 50 rows sorted by points:

```json
[{"name":"Fan Name","points":10}]
```

## Chat and Ask the Match

### Post chat message

`POST /api/matches/:id/chat` (bearer token required)

```json
{"text":"What a delivery!"}
```

Response (`201`):

```json
{"id":"<message-id>","text":"What a delivery!","name":"Fan Name","timestamp":"<ISO date>"}
```

The per-user rate limit is five messages per ten seconds. Obvious abusive content is rejected with `422`; an unavailable configured AI moderation provider returns `503`. Approved messages are persisted and emitted to the match room as a `chat` event.

### Ask the Match

`POST /api/matches/:id/ask`

```json
{"question":"What is the current score?"}
```

Response (`200`):

```json
{"answer":"The current score is 0/0 in 0.0 overs."}
```

Answers are computed from stored match deliveries. If AI is configured, it may select only from exact answers derived from those records; arbitrary model output is discarded. Unsupported questions receive a refusal in the `answer` field.

## Simulator

`POST /api/matches/:id/simulate` (admin bearer token required)

The only supported simulator match ID is `demo`. Response:

```json
{"status":"simulation triggered"}
```

The automatic simulator also generates and persists a ball every three seconds while the backend is running.

## WebSocket

Connect to:

```text
ws://localhost:5000/ws?matchId=demo&since=0
```

`matchId` selects the match; `since` is the last sequence received by the client. The server replays persisted missed deliveries in order before delivering queued live balls.

Events:

- `ball`: `{ "type":"ball", "seq":1, "ball":{...persisted ball...} }`
- `commentary`: `{ "seq":1, "commentary":"..." }`
- `chat`: `{ "id":"<message-id>", "text":"...", "name":"...", "timestamp":"..." }`
- `leaderboard`: array of `{ "name":"...", "points":0 }` rows, emitted after a completed over is scored.
- `recovery_error`: `{ "message":"..." }` if missed-ball recovery cannot complete.

## Error responses

Errors use a JSON `{ "message":"..." }` body. Common statuses: `400` invalid input, `401` missing/invalid bearer token, `403` insufficient role, `404` unknown match, `409` duplicate signup/prediction, `422` moderated chat rejection, `423` locked prediction, `429` chat rate limit, and `503` moderation provider unavailable.
