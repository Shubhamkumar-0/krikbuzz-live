import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ChevronRight, MessageCircle, Radio, Trophy, Users } from "lucide-react";
import api from "../services/api";

function displayDate(date) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full",
    timeZone: "Asia/Kolkata"
  }).format(new Date(`${date}T12:00:00+05:30`));
}

function displayUpdateTime(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata"
  }).format(new Date(value));
}

function displayMatchTime(value) {
  if (!value) return "Today";
  const dateTime = String(value);
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/i.test(dateTime) ? dateTime : `${dateTime}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "Today";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata"
  }).format(date);
}

function matchStatusLabel(match) {
  if (match.isLive) return "LIVE";
  if (/^match starts at\b/i.test(match.status || "")) return "SCHEDULED";
  return match.status || "Scheduled";
}

function isCompletedMatch(match) {
  return !match.isLive && /\b(?:won|draw|tied|tie|abandoned|cancelled|completed|ended|finished|result)\b/i.test(match.status || "");
}

function MatchGrid({ matches, previous = false }) {
  return <div className="today-match-grid">
    {matches.map(match => <Link className="today-match-link" to={`/live/${encodeURIComponent(match.id)}`}
      aria-label={`Open ${match.name} match centre`} key={match.id}>
      <article className="today-match-card">
        <header>
          <span className={`match-status ${match.isLive ? "is-live" : ""}`}>{matchStatusLabel(match)}</span>
          {match.matchType && <span className="match-type">{match.matchType}</span>}
        </header>
        <h3>{match.name}</h3>
        {match.teams.length > 0 && <p className="match-teams">{match.teams.join(" · ")}</p>}
        {match.score.length > 0 && <div className="provider-scores">
          {match.score.map((innings, index) => <div key={`${match.id}-${index}`}>
            <span>{innings.inning || `Innings ${index + 1}`}</span>
            <b>{innings.runs ?? "—"}/{innings.wickets ?? "—"}</b>
            {innings.overs != null && <small>{innings.overs} overs</small>}
          </div>)}
        </div>}
        <footer>
          <span>{match.venue || (previous ? "Completed match" : "Venue not listed")}</span>
          <span>{previous && match.date ? displayDate(match.date) : `${displayMatchTime(match.dateTimeGMT)} IST`}</span>
        </footer>
        <span className="match-open-hint">{match.isLive ? "Open live match centre" : "View match centre"} <ChevronRight size={15}/></span>
      </article>
    </Link>)}
  </div>;
}

export default function Home() {
  const [feed, setFeed] = useState(null);
  const [previousMatches, setPreviousMatches] = useState([]);
  const [previousError, setPreviousError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const response = await api.get("/api/matches/today");
      if (active.current) {
        setFeed(response.data);
        setError("");
      }
    } catch (requestError) {
      if (active.current) setError(requestError.response?.data?.message || "The real cricket feed could not be reached.");
    }
    try {
      const response = await api.get("/api/matches/provider/previous");
      if (active.current) {
        setPreviousMatches(response.data);
        setPreviousError("");
      }
    } catch (requestError) {
      if (active.current) setPreviousError(requestError.response?.data?.message || "Recent results could not be loaded.");
    } finally {
      if (active.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    active.current = true;
    load(true);
    const timer = setInterval(load, 60_000);
    return () => {
      active.current = false;
      clearInterval(timer);
    };
  }, [load]);

  const liveMatches = feed?.matches?.filter(match => match.isLive) || [];
  const completedToday = feed?.matches?.filter(isCompletedMatch) || [];
  const upcomingMatches = feed?.matches?.filter(match => !match.isLive && !isCompletedMatch(match)) || [];
  const resultsById = new Map(previousMatches.map(match => [match.id, match]));
  completedToday.forEach(match => {
    if (!resultsById.has(match.id)) resultsById.set(match.id, match);
  });
  const recentResults = [...resultsById.values()];

  return <main>
    <section className="hero">
      <div className="live-pill"><span/> REAL FIXTURES · INDIA TIME</div>
      <h1>Today's cricket,<br/><strong>without the guesswork.</strong></h1>
      <p>See provider-reported match status and scores. Real fixtures are kept separate from the challenge's ball-by-ball demo.</p>
      <a className="primary-button" href="#today-matches">See today's matches <span>↓</span></a>
    </section>

    <section className="today-section" id="today-matches" aria-labelledby="today-heading">
      <header className="today-heading">
        <div><span className="section-eyebrow">CRICKET DATA</span><h2 id="today-heading">Today's matches</h2></div>
        <span className="source-label">Source: CricketData.org</span>
      </header>

      {loading && <div className="feed-state" role="status">Loading today's real match data…</div>}
      {error && <div className="feed-error" role="alert">
        <span>{error} {feed ? "Showing the last successful update, if available." : "No simulated scores are substituted."}</span>
        <button type="button" onClick={() => load()} disabled={refreshing}>{refreshing ? "Retrying…" : "Retry"}</button>
      </div>}
      {!loading && feed && !feed.configured && <div className="feed-state feed-setup">
        <Radio size={20}/>
        <div><b>Real match feed not configured</b><p>Add a CricketData.org API key as <code>CRICKET_API_KEY</code> in the backend <code>.env</code> file, then restart the server. No fixture or score is fabricated.</p>
          <a href="https://cricketdata.org/member.aspx" target="_blank" rel="noreferrer">Get an API key <span aria-hidden="true">↗</span></a>
        </div>
      </div>}
      {!loading && feed?.configured && feed.matches.length === 0 && <div className="feed-state">
        {feed.warning
          ? "The fixture list is unavailable right now; no unverified matches are shown."
          : `No provider-listed fixtures were found for ${displayDate(feed.date)}.`}
      </div>}
      <section className="match-subsection" aria-labelledby="live-matches-heading">
        <header className="today-heading">
          <div><span className="section-eyebrow">LIVE COVERAGE</span><h2 id="live-matches-heading">Live matches</h2></div>
          <span className="source-label">{liveMatches.length} live</span>
        </header>
        {liveMatches.length > 0
          ? <MatchGrid matches={liveMatches}/>
          : <div className="feed-state">No live matches are listed by the provider right now.</div>}
      </section>
      <section className="match-subsection" aria-labelledby="upcoming-matches-heading">
        <header className="today-heading">
          <div><span className="section-eyebrow">TODAY</span><h2 id="upcoming-matches-heading">Upcoming matches</h2></div>
          <span className="source-label">{upcomingMatches.length} scheduled</span>
        </header>
        {upcomingMatches.length > 0
          ? <MatchGrid matches={upcomingMatches}/>
          : <div className="feed-state">No upcoming matches are listed for today.</div>}
      </section>
      <section className="match-subsection" aria-labelledby="previous-matches-heading">
        <header className="today-heading">
          <div><span className="section-eyebrow">SAVED RESULTS</span><h2 id="previous-matches-heading">Previous matches</h2></div>
          <span className="source-label">Recent completed matches</span>
        </header>
        {previousError && <p className="feed-warning" role="alert">{previousError}</p>}
        {recentResults.length > 0
          ? <MatchGrid matches={recentResults} previous/>
          : <div className="feed-state">Completed matches will appear here as their provider results are saved.</div>}
      </section>
      {feed?.warning && <p className="feed-warning" role="status">{feed.warning}</p>}
      {feed?.updatedAt && <p className="feed-updated">Provider data updated at {displayUpdateTime(feed.updatedAt)} IST. The score feed refreshes periodically.</p>}
    </section>

    <section className="demo-callout">
      <div><span className="section-eyebrow">ACCIO CHALLENGE</span><h2>Want the full interactive match centre?</h2>
        <p>The demo simulator generates synthetic deliveries every three seconds. It is for testing predictions, chat, commentary and WebSocket recovery—not a real fixture.</p></div>
      <Link className="primary-button" to="/match/demo">Open demo simulator <span>→</span></Link>
    </section>

    <section className="feature-grid" aria-label="Demo match features">
      <article><Activity/><h3>Demo WebSocket</h3><p>Persisted simulated deliveries with ordered reconnect recovery.</p></article>
      <article><Trophy/><h3>Over predictions</h3><p>Call the next over and climb the live leaderboard.</p></article>
      <article><Users/><h3>Fan chat</h3><p>Celebrate, debate and react together in the demo match.</p></article>
      <article><MessageCircle/><h3>Ask the Match</h3><p>Get factual answers grounded in stored demo deliveries.</p></article>
    </section>
  </main>;
}
