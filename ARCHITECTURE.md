# Krikbuzz Live Architecture

## System diagram

```text
             REST /api/* + Socket.IO /ws                  HTTPS (today's fixtures)
┌──────────────────────────────┐           ┌────────────────────────────┐            ┌──────────────────────┐
│ React + Vite browser         │──────────▶│ Express API + Socket.IO     │───────────▶│ CricketData.org API   │
│ Today's scores, demo, auth   │           │ JWT + role middleware       │            │ Fixtures and scores  │
└──────────────────────────────┘           └────────────┬───────────────┘            └──────────────────────┘
                                                        │ persist before broadcast
                                                        ▼
                                             ┌──────────────────────────────┐
                                             │ MongoDB / Mongoose           │
                                             │ User, Match, Ball,           │
                                             │ Prediction, ChatMessage      │
                                             └──────────────────────────────┘
                                                        ▲
                                                        │ every 3 seconds
                                             ┌──────────┴───────────────────┐        async, non-blocking
                                             │ Demo simulator (match=demo)  │───────▶ AI commentary / moderation
                                             └──────────────────────────────┘        Groq or OpenRouter (optional)
```

The provider adapter runs on the backend only. Its API key is never sent to the browser.

## Data model

- **User:** name, normalized unique email, bcrypt password hash, role (`fan` or `admin`). Password hashes are excluded from normal queries.
- **Match:** unique `matchId`, team names, current innings, status, and per-innings score totals.
- **Ball:** match ID, innings, match-global sequence, over/ball notation, batter runs, extras/type, wicket, legality, and commentary. A unique `{matchId, seq}` index prevents duplicate sequence numbers.
- **Prediction:** user, match, innings, over, one of `0-5`, `6-10`, `11+`, score, and scored flag. A unique `{userId, matchId, innings, over}` index enforces one prediction per user per over.
- **ChatMessage:** user, match, text, moderation state, and timestamps.

The score utility sums batter runs plus extras, counts wickets, counts only legal deliveries for overs, and calculates run rate as runs per six legal balls. Not-outs and wickets are independent from delivery legality.

## Delivery, sequence, and recovery flow

1. The demo simulator runs every three seconds for the fixed match ID `demo`.
2. A per-process per-match queue serializes simulator/manual generation. Sequence assignment reads the latest persisted match sequence and retries a unique-index collision, so innings do not reset the sequence.
3. The ball is stored before the scoreboard is incremented and before the event is broadcast. AI commentary runs asynchronously afterward and cannot hold up the ball event.
4. Fans connect to `/ws?matchId=demo&since=<seq>`. The server joins the match room, marks that socket as recovering, and streams persisted missed balls in ascending sequence.
5. Live balls arriving during recovery are queued for that socket. After replay, queued events are sent in order with already-replayed sequences omitted. The browser also de-duplicates and orders events, and requests missing sequences if it observes a gap.

REST ball recovery uses the same exclusive `since` cursor and returns up to 1,000 records per request. Clients continue from the last returned sequence when another page is needed. WebSocket recovery streams all persisted records after the cursor.

## Today's real fixture feed

- `GET /api/matches/today` calls CricketData.org's `currentMatches` and `matches` endpoints, filters provider fixtures to the current India Standard Time date, and returns normalized match summaries.
- Current scores are cached in-process for five minutes. The first four schedule pages (up to 100 results) are cached for six hours; provider failures are surfaced rather than replaced with demo data.
- Provider score snapshots are display-only and are not inserted as `Ball` documents. The demo simulator remains the only source of synthetic ball events, predictions, chat, and challenge WebSocket traffic.
- This provider integration does not promise ball-by-ball coverage; that depends on the provider's plan and endpoint access.

## Prediction flow

- A prediction is accepted only for the current innings and upcoming over; any delivery recorded for the requested over locks new predictions.
- An over ends after its sixth legal delivery. Wides/no-balls do not advance the legal-ball count, but their runs still contribute to the over total.
- At completion, the simulator scores each unscored prediction exactly once: 10 points for the actual bucket, 3 for either adjacent bucket, and 0 for the remaining bucket.
- The match room receives a leaderboard update after scoring.

## Chat and AI

- Chat requires bearer authentication, validates text length, applies the per-user five-per-ten-second limit, moderates, persists approved messages, then broadcasts them to the match room.
- The rate limiter is in-process memory. If a configured moderation provider fails or returns invalid JSON, the request fails with HTTP 503 rather than being accepted silently.
- Commentary provider output is accepted only if it exactly matches a factual candidate based on the ball fields. It otherwise falls back to a deterministic fact-only line.
- Ask the Match uses stored delivery data and deterministic calculations. If AI is configured, it can select only from exact fact-checked answer strings; questions outside supported stored statistics are refused before a provider call.

## Technical decisions and trade-offs

- **MongoDB:** one persistent store for matches, deliveries, auth, predictions, and chat; no Redis or new infrastructure is required.
- **Socket.IO:** provides WebSocket transport and reconnect support while keeping the required `/ws` path and `matchId`/`since` query contract.
- **Persist before publish:** clients can recover a delivery after a disconnect because an emitted ball always exists in MongoDB first.
- **No AI in the feed critical path:** optional provider latency/failure cannot delay delivery persistence or live broadcasts.
- **Separate real-score and demo feeds:** the provider supplies fixture/score summaries; stored delivery, prediction, chat, and WebSocket features remain tied to the explicit synthetic `demo` match.
- **Single-instance demo assumption:** simulator serialization and chat rate limits are process-local. Running multiple backend replicas would require distributed coordination and shared rate-limit state; Redis and such multi-instance support are intentionally not included.
- **Constrained Ask answers:** deterministic calculations provide candidate answers, and optional AI may select only an exact candidate. This avoids presenting generated or unsupported statistics as facts; only recognized questions about stored match data are answerable.
- **No chat-history endpoint:** chat is persisted, but the required API contract does not include history retrieval. Clients see new messages received while connected.

## Failure handling

The service refuses to start if MongoDB cannot be reached. Invalid credentials return 401; non-admin simulator access returns 403. An unavailable configured moderation service returns 503. Commentary provider errors use the factual fallback, and socket recovery errors are surfaced to the client before disconnecting that socket.
