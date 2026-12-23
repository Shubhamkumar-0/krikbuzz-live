import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { io } from "socket.io-client";
import { Activity, MessageCircle, Send, Trophy, Wifi } from "lucide-react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";

const BALL_PAGE_SIZE = 1000;

function calculateScore(balls) {
  const score = balls.reduce((totals, ball) => ({
    runs: totals.runs + ball.runs + ball.extras,
    wickets: totals.wickets + (ball.wicket ? 1 : 0),
    extras: totals.extras + ball.extras,
    legalBalls: totals.legalBalls + (ball.legal ? 1 : 0)
  }), { runs: 0, wickets: 0, extras: 0, legalBalls: 0 });
  return {
    ...score,
    overs: `${Math.floor(score.legalBalls / 6)}.${score.legalBalls % 6}`,
    runRate: score.legalBalls ? (score.runs * 6 / score.legalBalls).toFixed(2) : "0.00"
  };
}

export default function MatchPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [messages, setMessages] = useState([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("commentary");
  const [chatText, setChatText] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [asking, setAsking] = useState(false);
  const [predictionBusy, setPredictionBusy] = useState(false);
  const [submittedOver, setSubmittedOver] = useState(null);
  const lastSeq = useRef(0);
  const pendingBalls = useRef(new Map());
  const gapRecovery = useRef(null);

  const receiveBalls = useCallback((incoming, currentInnings) => {
    for (const ball of incoming) {
      if (ball.seq > lastSeq.current) pendingBalls.current.set(ball.seq, ball);
    }

    const ordered = [];
    while (pendingBalls.current.has(lastSeq.current + 1)) {
      const nextSeq = lastSeq.current + 1;
      ordered.push(pendingBalls.current.get(nextSeq));
      pendingBalls.current.delete(nextSeq);
      lastSeq.current = nextSeq;
    }

    if (ordered.length) {
      setBalls(previous => [...previous, ...ordered].slice(-40));
      const currentInningsBalls = ordered.filter(ball => ball.innings === currentInnings);
      if (currentInningsBalls.length) {
        setMatch(previous => {
          if (!previous) return previous;
          const score = { ...previous.score };
          for (const ball of currentInningsBalls) {
            score.runs = (score.runs || 0) + ball.runs + ball.extras;
            score.wickets = (score.wickets || 0) + (ball.wicket ? 1 : 0);
            score.extras = (score.extras || 0) + ball.extras;
            score.legalBalls = (score.legalBalls || 0) + (ball.legal ? 1 : 0);
          }
          score.overs = `${Math.floor(score.legalBalls / 6)}.${score.legalBalls % 6}`;
          score.runRate = score.legalBalls ? (score.runs * 6 / score.legalBalls).toFixed(2) : "0.00";
          return { ...previous, score };
        });
      }
    }
    return ordered.length;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let socket;

    async function load() {
      try {
        const [matchRes, boardRes] = await Promise.all([
          api.get(`/api/matches/${id}`),
          api.get(`/api/matches/${id}/leaderboard`)
        ]);
        let cursor = 0;
        let history = [];
        let page;
        do {
          const response = await api.get(`/api/matches/${id}/balls?since=${cursor}`);
          page = response.data.balls;
          history = history.concat(page);
          if (page.length) cursor = page[page.length - 1].seq;
        } while (page.length === BALL_PAGE_SIZE);
        if (cancelled) return;

        const currentInnings = matchRes.data.currentInnings;
        const currentInningsBalls = history.filter(ball => ball.innings === currentInnings);
        setMatch({ ...matchRes.data, score: calculateScore(currentInningsBalls) });
        setBalls(history.slice(-40));
        setLeaderboard(boardRes.data);
        lastSeq.current = cursor;

        socket = io(import.meta.env.VITE_API_URL || "http://localhost:5000", {
          path: "/ws",
          query: { matchId: id, since: String(lastSeq.current) }
        });
        socket.on("connect", () => setConnected(true));
        socket.on("disconnect", () => setConnected(false));
        socket.io.on("reconnect_attempt", () => {
          socket.io.opts.query.since = String(lastSeq.current);
        });
        socket.on("ball", event => {
          const count = receiveBalls([event.ball], currentInnings);
          if (count === 0 && event.seq > lastSeq.current && !gapRecovery.current) {
            gapRecovery.current = (async () => {
              try {
                let gapCursor = lastSeq.current;
                let page;
                do {
                  const response = await api.get(`/api/matches/${id}/balls?since=${gapCursor}`);
                  page = response.data.balls;
                  if (!page.length) break;
                  receiveBalls(page, currentInnings);
                  gapCursor = page[page.length - 1].seq;
                } while (page.length === BALL_PAGE_SIZE);
              } catch {
                setNotice("Some live deliveries could not be recovered. Reconnecting...");
              } finally {
                gapRecovery.current = null;
              }
            })();
          }
        });
        socket.on("commentary", ({ seq, commentary }) => {
          setBalls(previous => previous.map(ball => ball.seq === seq ? { ...ball, commentary } : ball));
        });
        socket.on("leaderboard", setLeaderboard);
        socket.on("chat", message => {
          setMessages(previous => previous.some(item => item.id === message.id) ? previous : [...previous, message]);
        });
        socket.on("recovery_error", event => setNotice(event.message || "Missed-ball recovery failed."));
      } catch {
        if (!cancelled) setNotice("Match data could not be loaded. Check the backend connection.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    pendingBalls.current.clear();
    gapRecovery.current = null;
    lastSeq.current = 0;
    load();
    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [id, receiveBalls]);

  async function sendChat(event) {
    event.preventDefault();
    if (!chatText.trim() || sendingChat) return;
    setSendingChat(true);
    setNotice("");
    try {
      await api.post(`/api/matches/${id}/chat`, { text: chatText });
      setChatText("");
    } catch (error) {
      setNotice(error.response?.data?.message || "Message could not be sent.");
    } finally {
      setSendingChat(false);
    }
  }

  async function ask(event) {
    event.preventDefault();
    if (!question.trim() || asking) return;
    setAsking(true);
    setAnswer("");
    try {
      const { data } = await api.post(`/api/matches/${id}/ask`, { question });
      setAnswer(data.answer);
    } catch (error) {
      setAnswer(error.response?.data?.message || "Could not answer that question.");
    } finally {
      setAsking(false);
    }
  }

  async function predict(bucket) {
    if (!match || predictionBusy) return;
    const over = Math.floor((match.score?.legalBalls || 0) / 6) + 1;
    setPredictionBusy(true);
    setNotice("");
    try {
      await api.post(`/api/matches/${id}/predictions`, {
        innings: match.currentInnings,
        over,
        bucket
      });
      setSubmittedOver(over);
      setNotice(`Prediction submitted for over ${over}: ${bucket} runs.`);
    } catch (error) {
      setNotice(error.response?.data?.message || "Prediction could not be submitted.");
    } finally {
      setPredictionBusy(false);
    }
  }

  if (loading) return <main className="loading-page" role="status">Loading demo match…</main>;
  if (!match) return <main className="loading-page"><p role="alert">{notice || "Match data is unavailable."}</p><Link to="/">Back to matches</Link></main>;

  const score = match.score || {};
  const inningsBalls = balls.filter(ball => ball.innings === match.currentInnings);
  const latestBall = inningsBalls.at(-1);
  const recentOver = latestBall ? inningsBalls.filter(ball => ball.over === latestBall.over) : [];
  const nextOver = Math.floor((score.legalBalls || 0) / 6) + 1;
  return <main className="match-page">
    <section className="match-header">
      <div><div className="series-line">DEMO SIMULATION · SYNTHETIC DELIVERIES</div><h1>{match.name}</h1></div>
      <div className={`connection ${connected ? "connected" : ""}`} role="status" aria-live="polite">
        <Wifi size={14}/>{connected ? "Simulator connected" : "Simulator offline"}
      </div>
    </section>
    {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}
    <section className="score-card" aria-label="Demo scoreboard" aria-live="polite">
      <div className="team-heading"><span className="team-badge ind">IND</span><div><b>{match.teams?.[0] || "India"}</b><small>Batting</small></div></div>
      <div className="score"><strong>{score.runs || 0}<i>/{score.wickets || 0}</i></strong><span>{score.overs || "0.0"} overs</span></div>
      <div className="score-meta"><div><small>Run rate</small><b>{score.runRate || "0.00"}</b></div><div><small>Extras</small><b>{score.extras || 0}</b></div></div>
    </section>
    <section className="recent-over" aria-label="Most recent over">
      <span>{latestBall ? `OVER ${latestBall.over}` : "LAST OVER"}</span><div>{recentOver.map(ball =>
        <b key={ball.seq} className={ball.wicket ? "wicket" : ball.runs + ball.extras >= 4 ? "boundary" : ""} title={`Over ${ball.over}.${ball.ball}`}>
          {ball.wicket ? "W" : ball.runs + ball.extras}
        </b>
      )}</div>
    </section>
    <section className="match-grid">
      <article className="card commentary-card">
        <div className="tabs" role="tablist" aria-label="Match feed">
          <button role="tab" aria-selected={tab === "commentary"} className={tab === "commentary" ? "active" : ""} onClick={() => setTab("commentary")}><Activity size={16}/> Commentary</button>
          <button role="tab" aria-selected={tab === "chat"} className={tab === "chat" ? "active" : ""} onClick={() => setTab("chat")}><MessageCircle size={16}/> Fan chat</button>
        </div>
        {tab === "commentary" ? <div className="timeline" aria-live="polite">
          {balls.length ? [...balls].reverse().map(ball => <div className="timeline-row" key={ball.seq}>
            <b>{ball.over}.{ball.ball}</b><span className={ball.wicket ? "ball-badge wicket" : "ball-badge"}>{ball.wicket ? "W" : ball.runs + ball.extras}</span>
            <p>{ball.commentary || "Commentary is being prepared…"}</p>
          </div>) : <div className="empty">Waiting for the first delivery.</div>}
        </div> : <div className="chat-box">
          <div className="messages" aria-live="polite">
            {messages.length ? messages.map(message => <p key={message.id}><b>{message.name}</b><span>{message.text}</span></p>) : <div className="empty">Join the conversation when the next message arrives.</div>}
          </div>
          {user ? <form onSubmit={sendChat}><label className="sr-only" htmlFor="chat-message">Your message</label><input id="chat-message" value={chatText} onChange={event => setChatText(event.target.value)} maxLength={500} placeholder="Say something…" disabled={sendingChat}/><button disabled={sendingChat || !chatText.trim()} aria-label="Send message"><Send size={18}/></button></form> : <Link className="chat-login" to="/login">Sign in to join fan chat</Link>}
        </div>}
      </article>
      <aside>
        <article className="card prediction-card"><h3><Trophy size={18}/> Predict the next over</h3><p>Choose the runs scored in the upcoming over.</p>
          {user ? <div className="prediction-options">{["0-5", "6-10", "11+"].map(bucket =>
            <button key={bucket} disabled={predictionBusy || submittedOver === nextOver} onClick={() => predict(bucket)}><b>{bucket}</b><span>runs</span></button>
          )}</div> : <Link className="chat-login" to="/login">Sign in to predict</Link>}
        </article>
        <article className="card leaderboard-card"><h3><Trophy size={18}/> Leaderboard</h3>
          {leaderboard.length ? leaderboard.slice(0, 5).map((row, index) => <div className="leader-row" key={row.name + index}><span>{index + 1}</span><b>{row.name}</b><strong>{row.points}</strong></div>) : <p className="empty">No predictions scored yet.</p>}
        </article>
        <article className="card ask-card"><h3>Ask the Match <span>AI</span></h3><form onSubmit={ask}>
          <label className="sr-only" htmlFor="match-question">Ask a question about the match</label>
          <input id="match-question" value={question} onChange={event => setQuestion(event.target.value)} placeholder="What’s the current score?" disabled={asking}/>
          <button disabled={asking || !question.trim()}>{asking ? "…" : "Ask"}</button>
        </form>{answer && <p className="answer" role="status">{answer}</p>}</article>
      </aside>
    </section>
  </main>;
}
