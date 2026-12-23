import { useEffect, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { io } from "socket.io-client";
import { Activity, MessageCircle, Send, Trophy, Wifi } from "lucide-react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";

export default function MatchPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [messages, setMessages] = useState([]);
  const [connected, setConnected] = useState(false);
  const [tab, setTab] = useState("commentary");
  const [chatText, setChatText] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const lastSeq = useRef(0);

  useEffect(() => {
    let socket;
    async function load() {
      try {
        const [matchRes, ballsRes, boardRes] = await Promise.all([
          api.get(`/api/matches/${id}`),
          api.get(`/api/matches/${id}/balls?since=0`),
          api.get(`/api/matches/${id}/leaderboard`)
        ]);
        setMatch(matchRes.data);
        setBalls(ballsRes.data.balls);
        lastSeq.current = ballsRes.data.balls.at(-1)?.seq || 0;
        setLeaderboard(boardRes.data);
        socket = io(import.meta.env.VITE_API_URL || "http://localhost:5000", {
          path: "/ws", query: { matchId: id, since: lastSeq.current }
        });
        socket.on("connect", () => setConnected(true));
        socket.on("disconnect", () => setConnected(false));
        socket.on("ball", ({ seq, ball }) => {
          if (seq <= lastSeq.current) return;
          lastSeq.current = seq;
          setBalls(prev => [...prev, ball].slice(-40));
          setMatch(prev => prev ? { ...prev, score: {
            runs: (prev.score?.runs || 0) + ball.runs + ball.extras,
            wickets: (prev.score?.wickets || 0) + (ball.wicket ? 1 : 0),
            legalBalls: (prev.score?.legalBalls || 0) + (ball.legal ? 1 : 0),
            overs: ball.legal ? `${Math.floor(((prev.score?.legalBalls || 0) + 1) / 6)}.${(((prev.score?.legalBalls || 0) + 1) % 6)}` : prev.score?.overs,
            runRate: "..."
          }} : prev);
        });
        socket.on("commentary", ({ seq, commentary }) => {
          setBalls(prev => prev.map(ball => ball.seq === seq ? { ...ball, commentary } : ball));
        });
        socket.on("chat", message => setMessages(prev => [...prev, message]));
      } catch { setNotice("Match data could not be loaded. Check the backend connection."); }
    }
    load();
    return () => socket?.disconnect();
  }, [id]);

  async function sendChat(event) {
    event.preventEvent?.();
    event.preventDefault();
    if (!chatText.trim()) return;
    try { await api.post(`/api/matches/${id}/chat`, { text: chatText }); setChatText(""); }
    catch (e) { setNotice(e.response?.data?.message || "Message could not be sent"); }
  }
  async function ask(event) {
    event.preventDefault();
    try { const { data } = await api.post(`/api/matches/${id}/ask`, { question }); setAnswer(data.answer); }
    catch (e) { setAnswer(e.response?.data?.message || "Could not answer that question"); }
  }
  async function predict(bucket) {
    const over = Math.floor((match?.score?.legalBalls || 0) / 6) + 1;
    try {
      await api.post(`/api/matches/${id}/predictions`, { innings: 1, over, bucket });
      setNotice(`Prediction submitted: ${bucket}`);
    } catch (e) { setNotice(e.response?.data?.message || "Prediction could not be submitted"); }
  }

  if (!match) return <main className="loading-page">{notice || "Loading live match..."}</main>;
  const score = match.score || {};
  return <main className="match-page">
    <section className="match-header">
      <div><div className="series-line">LIVE · T20 INTERNATIONAL</div><h1>{match.name}</h1></div>
      <div className={`connection ${connected ? "connected" : ""}`}><Wifi size={14}/>{connected ? "Live" : "Reconnecting"}</div>
    </section>
    {notice && <button className="notice" onClick={() => setNotice("")}>{notice} ×</button>}
    <section className="score-card">
      <div className="team-heading"><span className="team-badge ind">IND</span><div><b>{match.teams?.[0] || "India"}</b><small>Batting</small></div></div>
      <div className="score"><strong>{score.runs || 0}<i>/{score.wickets || 0}</i></strong><span>{score.overs || "0.0"} overs</span></div>
      <div className="score-meta"><div><small>Run rate</small><b>{score.runRate || "0.00"}</b></div><div><small>Extras</small><b>{score.extras || 0}</b></div></div>
    </section>
    <section className="recent-over"><span>THIS OVER</span><div>{[...balls].reverse().slice(0, 6).reverse().map(ball =>
      <b key={ball.seq} className={ball.wicket ? "wicket" : ball.runs >= 4 ? "boundary" : ""}>{ball.wicket ? "W" : ball.runs + ball.extras}</b>
    )}</div></section>
    <section className="match-grid">
      <article className="card commentary-card">
        <div className="tabs"><button className={tab==="commentary"?"active":""} onClick={()=>setTab("commentary")}><Activity size={16}/> Commentary</button><button className={tab==="chat"?"active":""} onClick={()=>setTab("chat")}><MessageCircle size={16}/> Fan chat</button></div>
        {tab === "commentary" ? <div className="timeline">{[...balls].reverse().map(ball => <div className="timeline-row" key={ball.seq}>
          <b>{ball.over}.{ball.ball}</b><span className={ball.wicket ? "ball-badge wicket" : "ball-badge"}>{ball.wicket ? "W" : ball.runs + ball.extras}</span><p>{ball.commentary || "Ball delivered."}</p>
        </div>)}</div> : <div className="chat-box"><div className="messages">{messages.length ? messages.map((m,i)=><p key={i}><b>{m.name}</b><span>{m.text}</span></p>) : <div className="empty">Be the first fan to send a message.</div>}</div>
          {user ? <form onSubmit={sendChat}><input value={chatText} onChange={e=>setChatText(e.target.value)} maxLength={500} placeholder="Say something..."/><button><Send size={18}/></button></form> : <Link className="chat-login" to="/login">Sign in to join fan chat</Link>}
        </div>}
      </article>
      <aside>
        <article className="card prediction-card"><h3><Trophy size={18}/> Predict the next over</h3><p>Runs in the next six-ball over</p>
          {user ? <div className="prediction-options"><button onClick={()=>predict("0-5")}><b>0–5</b><span>runs</span></button><button onClick={()=>predict("6-10")}><b>6–10</b><span>runs</span></button><button onClick={()=>predict("11+")}> <b>11+</b><span>runs</span></button></div> : <Link className="chat-login" to="/login">Sign in to predict</Link>}
        </article>
        <article className="card leaderboard-card"><h3><Trophy size={18}/> Leaderboard</h3>{leaderboard.length ? leaderboard.slice(0,5).map((row,i)=><div className="leader-row" key={i}><span>{i+1}</span><b>{row.name}</b><strong>{row.points}</strong></div>) : <p className="empty">No predictions scored yet</p>}</article>
        <article className="card ask-card"><h3>Ask the Match <span>AI</span></h3><form onSubmit={ask}><input value={question} onChange={e=>setQuestion(e.target.value)} placeholder="What's the current score?"/><button>Ask</button></form>{answer && <p className="answer">{answer}</p>}</article>
      </aside>
    </section>
  </main>;
}
