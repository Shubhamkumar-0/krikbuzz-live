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

### Today's real fixtures and scores

`GET /api/matches/today`

This supplementary endpoint reads CricketData.org's current-match and match-list APIs. It filters fixtures to the current date in India Standard Time and returns provider-reported scores; it does not create or persist synthetic deliveries.

Provider fixture snapshots are saved to MongoDB so completed games remain available in the recent-results list.

With `CRICKET_API_KEY` configured, the response is:

```json
{
  "configured": true,
  "source": "CricketData.org",
  "date": "2026-12-24",
  "updatedAt": "<ISO date>",
  "matches": [{
    "id": "<provider-match-id>",
    "name": "India vs Australia",
    "teams": ["India", "Australia"],
    "status": "Match in progress",
    "isLive": true,
    "score": [{"inning":"India Inning 1","runs":142,"wickets":3,"overs":16.2}]
  }]
}
```

Without a key it returns `{"configured":false,"source":"CricketData.org","date":"<India date>","matches":[]}`. A temporary current-score provider failure returns `503`; if only the schedule lookup fails, the response includes a `warning` and any available current matches. Current-score requests are cached for five minutes and schedule pages for six hours to respect provider quotas. Provider plan and coverage determine which fixtures and scores are available; this endpoint does not provide ball-by-ball events.

### Provider match centre

`GET /api/matches/provider/:id`

Use the provider match ID returned by `/api/matches/today`. If a fixture has rolled off today's list, the API resolves the ID through CricketData.org's `match_info` endpoint. Previously opened matches remain accessible when provider data is unavailable, but that fallback is explicitly marked `dataFresh: false` and does not show a stale score as current.

The response contains the provider's match summary and, when that match is marked `fantasyEnabled` and the API plan permits it, a detailed scorecard:

```json
{
  "id": "<provider-match-id>",
  "name": "India vs Australia",
  "isLive": true,
  "score": [{"inning":"India Inning 1","runs":142,"wickets":3,"overs":16.2}],
  "fantasyEnabled": true,
  "scorecardAvailable": true,
  "scorecard": [{"inning":"India Inning 1","batting":[],"bowling":[]}],
  "predictionAvailable": false
}
```

Detailed scorecards depend on CricketData.org match coverage and plan access. When unavailable, `scorecardAvailable` is `false` and `scorecardMessage` explains the limitation; provider-reported summary scores remain available. Opening the provider match centre registers that provider ID for its own persisted chat room. It never creates simulated balls. Scored predictions remain disabled until verified provider ball-by-ball data is available.

### Previous provider results

`GET /api/matches/provider/previous`

Returns the 20 most recently saved provider matches with a completed result. Each item includes its saved provider summary and scorecard when available. Opening a result refreshes it from the provider by match ID; saved details remain available if the provider cannot be reached.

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
For provider matches, this endpoint returns `423` until verified provider ball-by-ball data is available; it never scores predictions from simulated balls.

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

### Recent chat history

`GET /api/matches/:id/chat`

Returns up to 50 most recent persisted messages in chronological order:

```json
[{"id":"<message-id>","text":"What a delivery!","name":"Fan Name","timestamp":"<ISO date>"}]
```

The same endpoint serves demo and provider match rooms. Posting still requires a bearer token.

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

Errors use a JSON `{ "message":"..." }` body. Common statuses: `400` invalid input, `401` missing/invalid bearer token, `403` insufficient role, `404` unknown match, `409` duplicate signup/prediction, `422` moderated chat rejection, `423` locked prediction, `429` chat rate limit, and `503` provider or moderation service unavailable.
