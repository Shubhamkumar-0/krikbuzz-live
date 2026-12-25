import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, MessageCircle, RefreshCw, Trophy, Wifi } from "lucide-react";
import { io } from "socket.io-client";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";

const MATCH_REFRESH_MS = 5 * 60 * 1000;

function formatUpdateTime(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata"
  }).format(new Date(value));
}

function InningsScorecard({ innings, summary }) {
  const totals = innings.totals || {};
  return <article className="card live-innings-card">
    <header className="live-innings-heading">
      <h3>{innings.inning || "Innings"}</h3>
      <strong>{totals.R ?? summary?.runs ?? "—"}/{totals.W ?? summary?.wickets ?? "—"}</strong>
      <span>{totals.O ?? summary?.overs ?? "—"} overs</span>
    </header>
    {innings.batting?.length > 0 && <div className="live-table-wrap">
      <table className="live-score-table">
        <thead><tr><th>Batter</th><th>Dismissal</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
        <tbody>{innings.batting.map((row, index) => <tr key={`${row.batsman?.id || row.batsman?.name}-${index}`}>
          <td>{row.batsman?.name || "Batter"}</td>
          <td>{row["dismissal-text"] || "not out"}</td>
          <td>{row.r ?? "—"}</td><td>{row.b ?? "—"}</td><td>{row["4s"] ?? "—"}</td><td>{row["6s"] ?? "—"}</td><td>{row.sr ?? "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {innings.bowling?.length > 0 && <div className="live-table-wrap">
      <table className="live-score-table live-bowling-table">
        <thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>WD</th><th>NB</th><th>Eco</th></tr></thead>
        <tbody>{innings.bowling.map((row, index) => <tr key={`${row.bowler?.id || row.bowler?.name}-${index}`}>
          <td>{row.bowler?.name || "Bowler"}</td>
          <td>{row.o ?? "—"}</td><td>{row.m ?? "—"}</td><td>{row.r ?? "—"}</td><td>{row.w ?? "—"}</td>
          <td>{row.wd ?? "—"}</td><td>{row.nb ?? "—"}</td><td>{row.eco ?? "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {innings.extras && <p className="live-innings-extras">
      Extras: {innings.extras.r ?? 0} (w {innings.extras.w ?? 0}, nb {innings.extras.nb ?? 0}, b {innings.extras.b ?? 0}, lb {innings.extras.lb ?? 0})
    </p>}
  </article>;
}

export default function LiveMatchPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [match, setMatch] = useState(null);
  const [messages, setMessages] = useState([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [chatError, setChatError] = useState("");
  const [chatText, setChatText] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [updatedAt, setUpdatedAt] = useState("");
  const historyLoaded = useRef(false);
  const requestId = useRef(0);

  const loadMatch = useCallback(async (initial = false) => {
    const currentRequest = ++requestId.current;
    const isCurrentRequest = () => requestId.current === currentRequest;
    if (initial) setLoading(true);
    else setRefreshing(true);
    try {
      const { data } = await api.get(`/api/matches/provider/${encodeURIComponent(id)}`);
      if (!isCurrentRequest()) return;
      setMatch(data);
      setUpdatedAt(new Date().toISOString());
      setError("");
      if (!historyLoaded.current) {
        const history = await api.get(`/api/matches/${encodeURIComponent(id)}/chat`);
        if (!isCurrentRequest()) return;
        setMessages(previous => {
          const byId = new Map(history.data.map(message => [message.id, message]));
          previous.forEach(message => byId.set(message.id, message));
          return [...byId.values()].slice(-100);
        });
        historyLoaded.current = true;
      }
    } catch (requestError) {
      if (isCurrentRequest()) setError(requestError.response?.data?.message || "Live match details could not be loaded.");
    } finally {
      if (isCurrentRequest()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    historyLoaded.current = false;
    setMatch(null);
    setMessages([]);
    setError("");
    setLoading(true);
    setConnected(false);
    const socket = io(import.meta.env.VITE_API_URL || "http://localhost:5000", {
      path: "/ws",
      query: { matchId: id, since: "0" }
    });
    const addMessage = message => {
      if (active) {
        setMessages(previous =>
          previous.some(item => item.id === message.id) ? previous : [...previous, message].slice(-100)
        );
      }
    };
    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => setConnected(false));
    socket.on("chat", addMessage);
    loadMatch(true);
    const timer = setInterval(() => loadMatch(), MATCH_REFRESH_MS);
    return () => {
      active = false;
      requestId.current += 1;
      clearInterval(timer);
      socket.disconnect();
    };
  }, [id, loadMatch]);

  async function sendChat(event) {
    event.preventDefault();
    if (!chatText.trim() || sendingChat) return;
    setSendingChat(true);
    setChatError("");
    try {
      const { data } = await api.post(`/api/matches/${encodeURIComponent(id)}/chat`, { text: chatText });
      setMessages(previous => previous.some(message => message.id === data.id) ? previous : [...previous, data].slice(-100));
      setChatText("");
    } catch (requestError) {
      setChatError(requestError.response?.data?.message || "Message could not be sent.");
    } finally {
      setSendingChat(false);
    }
  }

  if (loading && !match) return <main className="loading-page" role="status">Loading provider match…</main>;
  if (!match) return <main className="loading-page">
    <p role="alert">{error || "Provider match details are unavailable."}</p>
    <button className="primary-button" onClick={() => loadMatch(true)}>Retry</button>
    <Link to="/">Back to matches</Link>
  </main>;

  return <main className="live-match-page">
    <Link className="live-back-link" to="/"><ArrowLeft size={16}/> Today's matches</Link>
    <header className="live-match-header">
      <div>
        <div className="live-match-kicker">CRICKETDATA.ORG · {match.matchType || "CRICKET"}</div>
        <h1>{match.name}</h1>
        <p>{match.teams.join(" · ")}{match.venue ? ` · ${match.venue}` : ""}</p>
      </div>
      <div className={`connection ${connected ? "connected" : ""}`} role="status" aria-live="polite">
        <Wifi size={14}/>{connected ? "Chat connected" : "Chat reconnecting"}
      </div>
    </header>

    {match.dataFresh === false && <div className="feed-state" role="status">{match.dataMessage}</div>}
    {error && <div className="feed-error" role="alert"><span>{error}</span><button onClick={() => loadMatch()}>Retry</button></div>}

    <section className="live-score-panel" aria-label="Provider-reported score">
      <div className="live-score-panel-heading">
        <div><span className={`match-status ${match.isLive ? "is-live" : ""}`}>{match.isLive ? "LIVE" : match.status}</span>
          <span className="live-score-source">{match.dataFresh === false ? "Saved match info" : "Official provider score"}</span></div>
        <button className="refresh-button" type="button" onClick={() => loadMatch()} disabled={refreshing} aria-label="Refresh live score">
          <RefreshCw size={15} className={refreshing ? "is-spinning" : ""}/>{refreshing ? "Refreshing" : "Refresh"}
        </button>
      </div>
      {match.score.length ? <div className="live-innings-scores">
        {match.score.map((innings, index) => <div className="live-innings-score" key={`${innings.inning}-${index}`}>
          <span>{innings.inning || `Innings ${index + 1}`}</span>
          <strong>{innings.runs ?? "—"}/{innings.wickets ?? "—"}</strong>
          <small>{innings.overs ?? "—"} overs</small>
        </div>)}
      </div> : <p className="live-no-score">
        {match.dataFresh === false ? "Current score unavailable; saved match details are shown." : "The provider has not published a score yet."}
      </p>}
      <p className="live-updated">
        {match.dataFresh === false
          ? `Match details last saved at ${formatUpdateTime(match.updatedAt)} IST.`
          : `Provider feed updated at ${formatUpdateTime(match.updatedAt || updatedAt)} IST. This view refreshes every five minutes.`}
      </p>
    </section>

    <div className="live-match-layout">
      <section className="live-scorecards" aria-labelledby="scorecard-heading">
        <div className="live-section-heading"><div><span className="section-eyebrow">OFFICIAL MATCH DATA</span><h2 id="scorecard-heading">Scorecard</h2></div></div>
        {match.scorecardAvailable && match.scorecard.length
          ? match.scorecard.map((innings, index) => <InningsScorecard
            key={`${innings.inning || "innings"}-${index}`}
            innings={innings}
            summary={match.score.find(item => item.inning === innings.inning)}
          />)
          : <div className="feed-state">{match.scorecardMessage}</div>}
      </section>

      <aside className="live-match-sidebar">
        <article className="card live-chat-card">
          <header className="live-chat-heading"><h2><MessageCircle size={18}/> Fan chat</h2><span>{messages.length} recent</span></header>
          <div className="live-chat-messages" aria-live="polite">
            {messages.length ? messages.map(message => <p key={message.id}><b>{message.name}</b><span>{message.text}</span></p>)
              : <div className="empty">No messages yet. Start the conversation.</div>}
          </div>
          {chatError && <p className="live-chat-error" role="alert">{chatError}</p>}
          {user ? <form className="live-chat-form" onSubmit={sendChat}>
            <label className="sr-only" htmlFor="live-chat-message">Your message</label>
            <input id="live-chat-message" value={chatText} onChange={event => setChatText(event.target.value)}
              maxLength={500} placeholder="Say something…" disabled={sendingChat}/>
            <button disabled={sendingChat || !chatText.trim()} aria-label="Send message"><MessageCircle size={17}/></button>
          </form> : <Link className="chat-login" to="/login">Sign in to join this match's chat</Link>}
        </article>

        <article className="card prediction-card live-prediction-card">
          <h3><Trophy size={18}/> Match predictions</h3>
          <p>{match.predictionMessage}</p>
        </article>
      </aside>
    </div>
  </main>;
}
