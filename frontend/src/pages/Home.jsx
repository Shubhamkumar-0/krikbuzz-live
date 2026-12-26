import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Radio, ShieldCheck, Trophy, Users } from "lucide-react";
import api from "../services/api";
import PhotoCredit from "../components/PhotoCredit";

function overText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function flagFor(team) {
  const normalized = String(team || "").toLowerCase();
  if (normalized.includes("india")) return "🇮🇳";
  if (normalized.includes("australia")) return "🇦🇺";
  return "";
}

export default function Home() {
  const [match, setMatch] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const { data } = await api.get("/api/matches/demo");
        if (active) {
          setMatch(data);
          setError("");
        }
      } catch {
        if (active) setError("The demo match is unavailable. Check that the backend is running.");
      } finally {
        if (active) setLoading(false);
      }
    }
    refresh();
    const timer = setInterval(refresh, 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const current = match?.innings?.find(innings => innings.innings === match.currentInnings);
  const previous = match?.innings?.find(innings => innings.innings !== match.currentInnings);
  const live = match?.status === "live";

  return <main id="main-content" className="home-page">
    <section className="home-hero">
      <div className="hero-copy">
        <div className="eyebrow"><span className={live ? "status-light is-live" : "status-light"}/>{live ? "SIMULATED MATCH · LIVE" : "KRIKBUZZ LIVE · MATCH CENTRE"}</div>
        <h1>Every ball.<br/><span>One moment.</span></h1>
        <p>Follow the match as it unfolds. Scores, commentary, predictions and fan chat—together in one place.</p>
        <Link className="button button-primary" to="/match/demo">Open match centre <ArrowRight size={17}/></Link>
        <p className="demo-disclaimer"><ShieldCheck size={15}/> Synthetic demo match. Not a real-world cricket feed.</p>
      </div>
      <div className="home-score-panel" aria-live="polite">
        <div className="panel-topline"><span><Radio size={14}/>{live ? "LIVE DEMO" : match?.status === "finished" ? "MATCH COMPLETE" : "MATCH CENTRE"}</span>
          {match && <span>Cycle {match.cycle}</span>}
        </div>
        {loading && <div className="score-panel-state">Connecting to the match…</div>}
        {error && <div className="score-panel-error" role="alert">{error}</div>}
        {match && current && <>
          <div className="score-panel-title">
            <div><span className="team-flag">{flagFor(current.battingTeam)}</span><span>{current.battingTeam}</span></div>
            <span className="innings-tag">INNINGS {match.currentInnings}</span>
          </div>
          <div className="home-score">{current.runs}<span>/{current.wickets}</span></div>
          <div className="home-score-sub">{overText(current.legalBalls)} overs <span>·</span> {match.oversLimit} over match</div>
          <div className="score-panel-divider"/>
          <div className="score-panel-stats">
            <div><span>Run rate</span><strong>{current.legalBalls ? (current.runs * 6 / current.legalBalls).toFixed(2) : "0.00"}</strong></div>
            {current.target && <div><span>Target</span><strong>{current.target}</strong></div>}
            <div><span>Extras</span><strong>{current.extras}</strong></div>
          </div>
          {previous && <div className="previous-innings">
            <span><span className="team-flag">{flagFor(previous.battingTeam)}</span>{previous.battingTeam}</span>
            <strong>{previous.runs}/{previous.wickets}<small> · {overText(previous.legalBalls)} ov</small></strong>
          </div>}
          {match.result && <p className="match-result">{match.result}</p>}
        </>}
        {!loading && !error && !match && <div className="score-panel-state">No match data is available.</div>}
      </div>
      <div className="hero-footnote"><span>One match. Every delivery.</span><span>Scores powered by the demo simulator</span>
        <PhotoCredit/>
      </div>
    </section>

    <section className="home-content">
      <div className="section-heading">
        <div><span className="eyebrow">YOUR MATCH CENTRE</span><h2>{match?.name || "Follow the match"}</h2></div>
        <Link className="text-link" to="/match/demo">Go to live match <ArrowUpRight size={16}/></Link>
      </div>
      <Link className="match-summary-card" to="/match/demo">
        <div className="match-summary-teams">
          {(match?.teams || []).map((team, index) => {
            const innings = match?.innings?.find(item => item.battingTeam === team);
            return <div className="summary-team" key={`${team}-${index}`}>
              <span className="team-flag">{flagFor(team)}</span>
              <span className="summary-team-name">{team}</span>
              <strong>{innings ? `${innings.runs}/${innings.wickets}` : "—"}</strong>
              <small>{innings ? `${overText(innings.legalBalls)} overs` : "Yet to bat"}</small>
            </div>;
          })}
        </div>
        <div className="summary-footer">
          <span>{live ? "Match in progress" : match?.status === "finished" ? "Match complete" : "Match centre"}</span>
          <span>Commentary, figures, predictions & chat <ArrowRight size={15}/></span>
        </div>
      </Link>

      <div className="feature-row" aria-label="Match centre features">
        <Link to="/match/demo#scorecard"><span className="feature-icon"><Radio size={19}/></span><span><strong>Ball-by-ball</strong><small>Follow every delivery</small></span><ArrowRight size={16}/></Link>
        <Link to="/match/demo#predictions"><span className="feature-icon"><Trophy size={19}/></span><span><strong>Predictions</strong><small>Pick the next over</small></span><ArrowRight size={16}/></Link>
        <Link to="/match/demo#chat"><span className="feature-icon"><Users size={19}/></span><span><strong>Fan chat</strong><small>Join the conversation</small></span><ArrowRight size={16}/></Link>
      </div>
    </section>
  </main>;
}
