import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  ArrowRight, CircleHelp, Flag, MessageCircle, Radio,
  Send, Sparkles, Target, Trophy, Wifi
} from "lucide-react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";

function currentInnings(match) {
  return match?.innings?.find(innings => innings.innings === match.currentInnings);
}

function scoreFromInnings(innings) {
  const legalBalls = innings?.legalBalls || 0;
  const runs = innings?.runs || 0;
  return {
    runs,
    wickets: innings?.wickets || 0,
    legalBalls,
    extras: innings?.extras || 0,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls ? (runs * 6 / legalBalls).toFixed(2) : "0.00"
  };
}

function overText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function compareWindow(left, right) {
  return (left.cycle - right.cycle) ||
    (left.innings - right.innings) ||
    (left.over - right.over);
}

function mergePredictionWindow(previous, incoming) {
  if (!incoming) return previous;
  const hasTuple = Number.isInteger(incoming.cycle) &&
    Number.isInteger(incoming.innings) &&
    Number.isInteger(incoming.over);
  if (!hasTuple) {
    return {
      ...incoming,
      locked: Boolean(incoming.locked || incoming.status !== "open"),
      status: incoming.status || (incoming.locked ? "locked" : "open")
    };
  }
  const hasPreviousTuple = previous &&
    Number.isInteger(previous.cycle) &&
    Number.isInteger(previous.innings) &&
    Number.isInteger(previous.over);
  if (hasPreviousTuple) {
    const order = compareWindow(incoming, previous);
    if (order < 0) return previous;
    const sameCycle = incoming.cycle === previous.cycle;
    const history = incoming.history !== undefined
      ? incoming.history
      : sameCycle
        ? (previous.history || [])
        : [];
    const totalPoints = incoming.totalPoints !== undefined
      ? incoming.totalPoints
      : sameCycle
        ? (previous.totalPoints || 0)
        : 0;
    if (order === 0) {
      const locked = Boolean(previous.locked || incoming.locked || incoming.status === "locked");
      return {
        ...previous,
        ...incoming,
        status: locked ? "locked" : "open",
        locked,
        openedAt: incoming.openedAt ?? previous.openedAt ?? null,
        closesAt: incoming.closesAt ?? previous.closesAt ?? null,
        prediction: incoming.prediction !== undefined ? incoming.prediction : (previous.prediction ?? null),
        history,
        totalPoints
      };
    }
    const locked = Boolean(incoming.locked || incoming.status !== "open");
    return {
      cycle: incoming.cycle,
      innings: incoming.innings,
      over: incoming.over,
      status: locked ? "locked" : "open",
      openedAt: incoming.openedAt ?? null,
      closesAt: incoming.closesAt ?? null,
      serverTime: incoming.serverTime ?? null,
      locked,
      prediction: incoming.prediction ?? null,
      history,
      totalPoints
    };
  }
  const locked = Boolean(incoming.locked || incoming.status !== "open");
  return {
    cycle: incoming.cycle,
    innings: incoming.innings,
    over: incoming.over,
    status: locked ? "locked" : "open",
    openedAt: incoming.openedAt ?? null,
    closesAt: incoming.closesAt ?? null,
    serverTime: incoming.serverTime ?? null,
    locked,
    prediction: incoming.prediction ?? null,
    history: incoming.history || [],
    totalPoints: incoming.totalPoints || 0
  };
}

function predictionOutcomeLabel(outcome) {
  if (outcome === "exact") return "Exact";
  if (outcome === "close") return "Close";
  if (outcome === "miss") return "Miss";
  return "Pending";
}

function socketUrl(matchId, since) {
  const base = new URL(import.meta.env.VITE_API_URL || window.location.origin);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = "/ws";
  base.search = new URLSearchParams({ matchId, since: String(since) }).toString();
  return base.toString();
}

function flagFor(team) {
  const normalized = String(team || "").toLowerCase();
  if (normalized.includes("india")) return "🇮🇳";
  if (normalized.includes("australia")) return "🇦🇺";
  return "";
}

function deliveryBadge(ball) {
  if (ball.wicket) return "W";
  if (ball.extraType === "wide") return "Wd";
  if (ball.extraType === "no-ball") return "Nb";
  if (ball.extraType === "bye") return `B${ball.extras || ""}`;
  if (ball.extraType === "leg-bye") return `Lb${ball.extras || ""}`;
  return String(ball.runs);
}

function deliveryClass(ball) {
  if (ball.wicket) return "wicket";
  if (["wide", "no-ball"].includes(ball.extraType)) return "extra";
  if (ball.runs === 6) return "six";
  if (ball.runs === 4) return "four";
  return "neutral";
}

function deliveryDescription(ball) {
  if (ball.wicket) return `Wicket${ball.wicketType ? ` · ${ball.wicketType}` : ""}`;
  if (ball.extraType === "wide") return `Wide · ${ball.extras} extra${ball.extras === 1 ? "" : "s"}`;
  if (ball.extraType === "no-ball") return `No-ball · ${ball.extras} extra${ball.extras === 1 ? "" : "s"}`;
  if (ball.extraType === "bye") return `${ball.extras} bye${ball.extras === 1 ? "" : "s"}`;
  if (ball.extraType === "leg-bye") return `${ball.extras} leg-bye${ball.extras === 1 ? "" : "s"}`;
  if (ball.runs === 0) return "Dot ball";
  if (ball.runs === 1) return "1 run";
  if (ball.runs === 4) return "Four";
  if (ball.runs === 6) return "Six";
  return `${ball.runs} runs`;
}

function buildBallLabels(inningsBalls) {
  const labels = new Map();
  if (!inningsBalls.length) return labels;
  const legalCounts = new Map();
  const first = inningsBalls[0];
  const hasFullFirstOver = first.ball <= 1 || first.seq === 1;
  for (const ball of inningsBalls) {
    if (ball.over === first.over && !hasFullFirstOver) {
      labels.set(ball.seq, `${ball.over}.${ball.ball}`);
      continue;
    }
    const current = legalCounts.get(ball.over) || 0;
    const next = ball.legal ? current + 1 : current;
    legalCounts.set(ball.over, next);
    labels.set(ball.seq, `${ball.over}.${next}`);
  }
  return labels;
}

export default function MatchPage() {
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [messages, setMessages] = useState([]);
  const [prediction, setPrediction] = useState(null);
  const [predictionCountdown, setPredictionCountdown] = useState(0);
  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [chatText, setChatText] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [asking, setAsking] = useState(false);
  const [predictionBusy, setPredictionBusy] = useState(false);
  const lastSeq = useRef(0);
  const matchRef = useRef(null);
  const pendingBalls = useRef(new Map());
  const gapRecovery = useRef(null);
  const socketRef = useRef(null);
  const countdownExpiredRef = useRef("");
  const predictionRequestRef = useRef(0);

  useEffect(() => {
    if (loading || !location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loading, location.hash]);

  const refreshPrediction = useCallback(async () => {
    const activeMatch = matchRef.current;
    const innings = currentInnings(activeMatch);
    if (!user) {
      setPrediction(previous => previous ? { ...previous, prediction: null, history: [], totalPoints: 0 } : null);
      return;
    }
    if (!activeMatch || !innings) {
      setPrediction(null);
      return;
    }
    const requestId = ++predictionRequestRef.current;
    const requestStarted = Date.now();
    try {
      const { data } = await api.get(`/api/matches/${id}/predictions/me`);
      if (requestId !== predictionRequestRef.current) return;
      const requestEnded = Date.now();
      if (data.serverTime) {
        const estimatedClientNow = (requestStarted + requestEnded) / 2;
        setServerTimeOffset(new Date(data.serverTime).getTime() - estimatedClientNow);
      }
      setPrediction(previous => mergePredictionWindow(previous, data));
    } catch (error) {
      if (requestId === predictionRequestRef.current) {
        setNotice(error.response?.data?.message || "Prediction status could not be loaded.");
      }
    }
  }, [id, user]);

  useEffect(() => {
    if (!prediction?.closesAt || prediction.status !== "open" || prediction.locked || match?.status !== "live") {
      setPredictionCountdown(0);
      countdownExpiredRef.current = "";
      return undefined;
    }
    const expiresAt = new Date(prediction.closesAt).getTime();
    let retryTimer;
    const updateCountdown = () => {
      const serverNow = Date.now() + serverTimeOffset;
      const remaining = Math.max(0, Math.ceil((expiresAt - serverNow) / 1000));
      setPredictionCountdown(remaining);
      if (remaining === 0 && countdownExpiredRef.current !== prediction.closesAt) {
        countdownExpiredRef.current = prediction.closesAt;
        refreshPrediction();
        if (user) {
          retryTimer = setTimeout(() => {
            refreshPrediction();
          }, 600);
        }
      }
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 250);
    return () => {
      clearInterval(timer);
      clearTimeout(retryTimer);
    };
  }, [prediction?.closesAt, prediction?.status, prediction?.locked, match?.status, serverTimeOffset, refreshPrediction, user]);

  const receiveBalls = useCallback(incoming => {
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
    if (!ordered.length) return 0;

    setBalls(previous => [...previous, ...ordered].slice(-40));
    const previous = matchRef.current;
    let updated = previous;
    let completedOver = false;
    if (previous) {
      updated = { ...previous, innings: previous.innings.map(item => ({ ...item })) };
      for (const ball of ordered) {
        if (ball.cycle !== updated.cycle || ball.innings !== updated.currentInnings) continue;
        const inning = updated.innings.find(item => item.innings === ball.innings);
        if (!inning) continue;
        const legalBefore = inning.legalBalls;
        inning.runs += ball.runs + ball.extras;
        inning.wickets += ball.wicket ? 1 : 0;
        inning.legalBalls += ball.legal ? 1 : 0;
        inning.extras += ball.extras;
        completedOver ||= ball.legal && legalBefore > 0 && inning.legalBalls % 6 === 0;
        const stats = {
          batters: (updated.playerStats?.batters || []).map(player => ({ ...player })),
          bowlers: (updated.playerStats?.bowlers || []).map(player => ({ ...player }))
        };
        let batter = stats.batters.find(player => player.name === ball.striker);
        if (!batter && ball.striker) {
          batter = { name: ball.striker, runs: 0, balls: 0, fours: 0, sixes: 0, dismissals: 0 };
          stats.batters.push(batter);
        }
        if (batter) {
          batter.runs += ball.runs;
          batter.balls += ball.facedBall ? 1 : 0;
          batter.fours += ball.runs === 4 ? 1 : 0;
          batter.sixes += ball.runs === 6 ? 1 : 0;
          batter.dismissals += ball.wicket ? 1 : 0;
          batter.strikeRate = batter.balls ? (batter.runs * 100 / batter.balls).toFixed(2) : "0.00";
        }
        let bowler = stats.bowlers.find(player => player.name === ball.bowler);
        if (!bowler && ball.bowler) {
          bowler = { name: ball.bowler, legalBalls: 0, runsConceded: 0, wickets: 0 };
          stats.bowlers.push(bowler);
        }
        if (bowler) {
          bowler.legalBalls += ball.legal ? 1 : 0;
          bowler.runsConceded += ball.runs + (["bye", "leg-bye"].includes(ball.extraType) ? 0 : ball.extras);
          bowler.wickets += ball.wicket && ball.wicketType !== "run out" ? 1 : 0;
          bowler.overs = `${Math.floor(bowler.legalBalls / 6)}.${bowler.legalBalls % 6}`;
          bowler.economy = bowler.legalBalls ? (bowler.runsConceded * 6 / bowler.legalBalls).toFixed(2) : "0.00";
        }
        updated.playerStats = stats;
      }
      updated.score = scoreFromInnings(currentInnings(updated));
      matchRef.current = updated;
      setMatch(updated);
    }
    if (completedOver) refreshPrediction();
    return ordered.length;
  }, [refreshPrediction]);

  const recoverGap = useCallback(async () => {
    if (gapRecovery.current) return gapRecovery.current;
    gapRecovery.current = (async () => {
      try {
        let cursor = lastSeq.current;
        let page;
        do {
          const response = await api.get(`/api/matches/${id}/balls`, {
            params: { since: cursor, limit: 1000 }
          });
          page = response.data.balls;
          if (!page.length) break;
          receiveBalls(page);
          cursor = page[page.length - 1].seq;
        } while (page.length === 1000);
      } catch {
        setNotice("Some deliveries could not be recovered yet. The client will retry on reconnect.");
      } finally {
        gapRecovery.current = null;
      }
    })();
    return gapRecovery.current;
  }, [id, receiveBalls]);

  useEffect(() => {
    let active = true;
    let reconnectTimer;
    let reconnectDelay = 500;
    let hasConnectedOnce = false;

    async function load() {
      try {
        const requests = [
          api.get(`/api/matches/${id}`),
          api.get(`/api/matches/${id}/leaderboard`),
          api.get(`/api/matches/${id}/chat`)
        ];
        const [matchResponse, boardResponse, chatResponse] = await Promise.all(requests);
        if (!active) return;
        const initial = {
          ...matchResponse.data,
          score: scoreFromInnings(currentInnings(matchResponse.data))
        };
        matchRef.current = initial;
        setMatch(initial);
        setBalls(matchResponse.data.recentBalls || []);
        setLeaderboard(boardResponse.data);
        setMessages(chatResponse.data.slice(-50));
        lastSeq.current = matchResponse.data.lastSeq || 0;
        pendingBalls.current.clear();
        await refreshPrediction();
      } catch (error) {
        if (active) setNotice(error.response?.data?.message || "Match data could not be loaded. Check the backend connection.");
        return;
      } finally {
        if (active) setLoading(false);
      }

      function connect() {
        if (!active) return;
        const socket = new WebSocket(socketUrl(id, lastSeq.current));
        socketRef.current = socket;
        socket.onopen = () => {
          reconnectDelay = 500;
          setConnected(true);
          if (hasConnectedOnce) {
            refreshPrediction();
            api.get(`/api/matches/${id}`).then(({ data }) => {
              if (!active) return;
              const previous = matchRef.current;
              const nextLastSeq = data.lastSeq || 0;
              if (!previous || data.cycle !== previous.cycle || nextLastSeq > lastSeq.current) {
                const updated = {
                  ...data,
                  score: scoreFromInnings(currentInnings(data))
                };
                matchRef.current = updated;
                setMatch(updated);
                setBalls(data.recentBalls || []);
                lastSeq.current = data.cycle !== previous?.cycle
                  ? nextLastSeq
                  : Math.max(lastSeq.current, nextLastSeq);
                for (const seq of pendingBalls.current.keys()) {
                  if (seq <= lastSeq.current) pendingBalls.current.delete(seq);
                }
              }
            }).catch(() => {});
            api.get(`/api/matches/${id}/leaderboard`)
              .then(({ data }) => { if (active) setLeaderboard(data); })
              .catch(() => {});
            api.get(`/api/matches/${id}/chat`)
              .then(({ data }) => { if (active) setMessages(data.slice(-50)); })
              .catch(() => {});
          }
          hasConnectedOnce = true;
        };
        socket.onmessage = event => {
          let message;
          try {
            message = JSON.parse(event.data);
          } catch {
            setNotice("The live connection sent an invalid message.");
            return;
          }
          if (message.type === "ball") {
            const count = receiveBalls([message.ball]);
            if (count === 0 && message.seq > lastSeq.current) recoverGap();
          } else if (message.type === "commentary") {
            setBalls(previous => previous.map(ball => ball.seq === message.seq
              ? { ...ball, commentary: message.commentary }
              : ball));
          } else if (message.type === "leaderboard") {
            setLeaderboard(message.leaderboard || []);
            refreshPrediction();
          } else if (message.type === "chat") {
            setMessages(previous => previous.some(item => item.id === message.id)
              ? previous
              : [...previous, message].slice(-50));
          } else if (message.type === "predictionWindow") {
            if (message.serverTime) {
              setServerTimeOffset(new Date(message.serverTime).getTime() - Date.now());
            }
            setPrediction(previous => mergePredictionWindow(previous, message));
          } else if (message.type === "match") {
            const previous = matchRef.current;
            const updated = {
              ...previous,
              ...message.match,
              score: scoreFromInnings(currentInnings(message.match)),
              playerStats: previous?.cycle === message.match.cycle &&
                previous?.currentInnings === message.match.currentInnings
                ? previous.playerStats
                : { batters: [], bowlers: [] }
            };
            if (previous?.cycle !== updated.cycle) setBalls([]);
            matchRef.current = updated;
            setMatch(updated);
            if (updated.status !== "live") {
              setPrediction(prev => prev ? { ...prev, status: "locked", locked: true } : prev);
            }
            refreshPrediction();
          } else if (message.type === "error") {
            setNotice(message.message || "The live connection reported an error.");
          }
        };
        socket.onclose = () => {
          setConnected(false);
          if (active) {
            reconnectTimer = setTimeout(() => {
              connect();
              reconnectDelay = Math.min(reconnectDelay * 2, 10_000);
            }, reconnectDelay);
          }
        };
        socket.onerror = () => socket.close();
      }
      connect();
    }

    pendingBalls.current.clear();
    gapRecovery.current = null;
    lastSeq.current = 0;
    setLoading(true);
    load();
    return () => {
      active = false;
      clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
  }, [id, refreshPrediction, receiveBalls, recoverGap]);

  async function sendChat(event) {
    event.preventDefault();
    if (!chatText.trim() || sendingChat) return;
    setSendingChat(true);
    setNotice("");
    try {
      const { data } = await api.post(`/api/matches/${id}/chat`, { text: chatText });
      setMessages(previous => previous.some(message => message.id === data.id)
        ? previous
        : [...previous, data].slice(-50));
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
    const activeMatch = matchRef.current;
    const innings = currentInnings(activeMatch);
    if (!activeMatch || !innings || predictionBusy || prediction?.locked ||
      prediction?.status !== "open" || predictionCountdown <= 0 || prediction?.prediction) return;
    const over = prediction?.over || Math.floor((innings.legalBalls || 0) / 6) + 1;
    setPredictionBusy(true);
    setNotice("");
    try {
      await api.post(`/api/matches/${id}/predictions`, {
        cycle: prediction?.cycle || activeMatch.cycle,
        innings: prediction?.innings || activeMatch.currentInnings,
        over,
        bucket
      });
      predictionRequestRef.current += 1;
      const cycle = prediction?.cycle || activeMatch.cycle;
      const targetInnings = prediction?.innings || activeMatch.currentInnings;
      setPrediction(previous => {
        const existingHistory = previous?.history || [];
        const entry = {
          cycle,
          innings: targetInnings,
          over,
          bucket,
          scored: false,
          points: 0,
          actualRuns: null,
          actualBucket: null,
          outcome: "pending"
        };
        const nextHistory = [
          entry,
          ...existingHistory.filter(item =>
            !(item.cycle === cycle && item.innings === targetInnings && item.over === over)
          )
        ];
        return { ...previous, prediction: { bucket, scored: false }, history: nextHistory };
      });
      setNotice(`Prediction submitted for over ${over}: ${bucket} runs.`);
    } catch (error) {
      setNotice(error.response?.data?.message || "Prediction could not be submitted.");
      refreshPrediction();
    } finally {
      setPredictionBusy(false);
    }
  }

  if (loading) return <main id="main-content" className="loading-page" role="status">Loading demo match…</main>;
  if (!match) return <main id="main-content" className="loading-page">
    <p role="alert">{notice || "Match data is unavailable."}</p><Link className="text-link" to="/">Back to matches</Link>
  </main>;

  const innings = currentInnings(match);
  const score = match.score || scoreFromInnings(innings);
  const inningsBalls = balls.filter(ball => ball.cycle === match.cycle && ball.innings === match.currentInnings);
  const ballLabels = buildBallLabels(inningsBalls);
  const latestBall = inningsBalls.at(-1);
  const formatBallLabel = ball => ballLabels.get(ball.seq) || `${ball.over}.${ball.ball}`;
  const batting = match.playerStats?.batters || [];
  const bowling = match.playerStats?.bowlers || [];
  const opponentTeam = match.teams.find(team => team !== innings?.battingTeam);
  const opponentInnings = match.innings.find(item => item.battingTeam === opponentTeam);
  const ballsRemaining = Math.max(0, match.oversLimit * 6 - score.legalBalls);
  const runsNeeded = innings?.target ? Math.max(0, innings.target - score.runs) : null;
  const requiredRate = runsNeeded !== null && ballsRemaining > 0
    ? (runsNeeded * 6 / ballsRemaining).toFixed(2)
    : null;
  const overNumber = match.status === "finished"
    ? latestBall?.over || Math.max(1, Math.ceil(score.legalBalls / 6))
    : Math.floor(score.legalBalls / 6) + 1;
  const overBalls = inningsBalls.filter(ball => ball.over === overNumber);
  const legalBallsInOver = overBalls.filter(ball => ball.legal).length;
  const pendingSlots = match.status === "live" ? Math.max(0, 6 - legalBallsInOver) : 0;
  const overRuns = overBalls.reduce((total, ball) => total + ball.runs + ball.extras, 0);
  const predictionLocked = prediction?.locked || prediction?.status !== "open" ||
    predictionCountdown <= 0 || prediction?.prediction || match.status !== "live";
  const inningsLabel = match.currentInnings === 1 ? "1ST INNINGS" : "2ND INNINGS";
  const targetForDisplay = innings?.target;

  return <main id="main-content" className="match-page">
    <div className="match-page-heading">
      <div><div className="eyebrow">DEMO MATCH CENTRE <span className="heading-separator">/</span> CYCLE {match.cycle}</div>
        <h1>{match.name}</h1>
      </div>
      <div className={`connection ${connected ? "connected" : ""}`} role="status" aria-live="polite">
        <Wifi size={15}/>{connected ? "Connected" : "Reconnecting"}
      </div>
    </div>

    {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}

    <section className="match-scoreboard" aria-label="Live scoreboard" aria-live="polite">
      <div className="scoreboard-topline">
        <span className={`scoreboard-live ${match.status === "live" ? "is-live" : ""}`}>
          <span className="status-light"/> {match.status === "finished" ? "MATCH COMPLETE" : match.status === "live" ? "LIVE DEMO" : match.status}
        </span>
        <span>{inningsLabel} <i/> {match.oversLimit}-OVER MATCH</span>
      </div>
      <div className="scoreboard-main">
        <div className="scoreboard-team batting-team">
          <div className="scoreboard-team-name"><span className="team-flag">{flagFor(innings?.battingTeam)}</span><span>{innings?.battingTeam}</span><small>Batting</small></div>
          <div className="scoreboard-score"><strong>{score.runs}</strong><span>/{score.wickets}</span><small>{score.overs} overs</small></div>
        </div>
        <div className="scoreboard-vs" aria-hidden="true">VS</div>
        <div className="scoreboard-team opponent-team">
          <div className="scoreboard-team-name"><span className="team-flag">{flagFor(opponentTeam)}</span><span>{opponentTeam}</span><small>{opponentInnings ? "Innings complete" : "Yet to bat"}</small></div>
          <div className="opponent-score">{opponentInnings
            ? <><strong>{opponentInnings.runs}/{opponentInnings.wickets}</strong><small>{overText(opponentInnings.legalBalls)} overs</small></>
            : <span>—</span>}
          </div>
        </div>
      </div>
      <div className="scoreboard-metrics">
        <div><span>Run rate</span><strong>{score.runRate}</strong></div>
        {targetForDisplay && <div><span>Target</span><strong>{targetForDisplay}</strong></div>}
        {runsNeeded !== null && <div><span>Required</span><strong>{runsNeeded} off {ballsRemaining}</strong></div>}
        <div><span>Balls left</span><strong>{ballsRemaining}</strong></div>
        {requiredRate && <div><span>Required rate</span><strong>{requiredRate}</strong></div>}
        {!targetForDisplay && <div><span>Extras</span><strong>{score.extras}</strong></div>}
      </div>
      {match.status === "finished" && match.result && <div className="scoreboard-result">{match.result}. A new cycle starts automatically.</div>}
    </section>

    <section className="over-card card" aria-label={`Over ${overNumber} deliveries`}>
      <div className="over-heading"><div><span className="eyebrow">{match.status === "finished" ? "LAST OVER" : "THIS OVER"}</span><strong>Over {overNumber}</strong></div>
        <span className="over-total">{overRuns} <small>runs</small></span>
      </div>
      <div className="delivery-slots">
        {overBalls.map(ball => <span key={ball.seq} className={`delivery-indicator ${deliveryClass(ball)}`}
          aria-label={`Ball ${formatBallLabel(ball)}: ${deliveryDescription(ball)}`}
          title={`${formatBallLabel(ball)} · ${deliveryDescription(ball)}`}>{deliveryBadge(ball)}</span>)}
        {Array.from({ length: pendingSlots }, (_, index) => <span className="delivery-indicator pending"
          key={`pending-${overNumber}-${index}`} aria-label={`Legal ball ${legalBallsInOver + index + 1} pending`}/>)}
      </div>
      {latestBall && <div className="latest-delivery">
        <span className={`delivery-indicator ${deliveryClass(latestBall)}`}>{deliveryBadge(latestBall)}</span>
        <span className="latest-copy"><small>Latest delivery · {formatBallLabel(latestBall)}</small>
          <strong>{deliveryDescription(latestBall)}</strong>
          <span>{latestBall.commentary || "Commentary is being prepared from this delivery."}</span>
        </span>
      </div>}
    </section>

    <div className="match-content-grid">
      <div className="match-main-column">
        <section id="scorecard" className="card innings-card anchor-section">
          <div className="card-heading">
            <div><span className="eyebrow">SCORECARD</span><h2>Innings & player figures</h2></div>
            <span className="figures-note">Current innings figures</span>
          </div>
          <div className="innings-summary-list">
            {match.innings.map(item => <div className={`innings-summary ${item.innings === match.currentInnings ? "current" : ""}`} key={item.innings}>
              <div><span className="team-flag">{flagFor(item.battingTeam)}</span><span><strong>{item.battingTeam}</strong><small>Innings {item.innings}{item.target ? ` · Target ${item.target}` : ""}</small></span></div>
              <strong className="innings-total">{item.runs}/{item.wickets}<small>{overText(item.legalBalls)} ov</small></strong>
            </div>)}
          </div>
          <div className="figures-grid">
            <div>
              <h3>Batting</h3>
              {batting.length ? <div className="table-scroll"><table className="figures-table">
                <thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
                <tbody>{batting.map(player => <tr key={player.name}><th scope="row">{player.name}</th><td>{player.runs}</td><td>{player.balls}</td><td>{player.fours}</td><td>{player.sixes}</td><td>{player.strikeRate}</td></tr>)}</tbody>
              </table></div> : <p className="empty compact-empty">Figures will appear after a delivery.</p>}
            </div>
            <div>
              <h3>Bowling</h3>
              {bowling.length ? <div className="table-scroll"><table className="figures-table">
                <thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Eco</th></tr></thead>
                <tbody>{bowling.map(player => <tr key={player.name}><th scope="row">{player.name}</th><td>{player.overs}</td><td>{player.runsConceded}</td><td>{player.wickets}</td><td>{player.economy}</td></tr>)}</tbody>
              </table></div> : <p className="empty compact-empty">Figures will appear after a delivery.</p>}
            </div>
          </div>
          {match.currentInnings === 2 && innings?.target && <p className="innings-chase-note"><Target size={15}/> {runsNeeded} runs needed from {ballsRemaining} balls to reach {innings.target}.</p>}
        </section>

        <section className="card commentary-card anchor-section" aria-label="Ball-by-ball commentary">
          <div className="card-heading"><div><span className="eyebrow">LIVE MATCH FEED</span><h2><Radio size={18}/> Ball-by-ball</h2></div>
            <span className={`feed-connection ${connected ? "connected" : ""}`}><span/> {connected ? "Updating" : "Reconnecting"}</span>
          </div>
          <div className="timeline" aria-live="polite">
            {inningsBalls.length ? [...inningsBalls].reverse().map(ball => <article className="timeline-row" key={ball.seq}>
              <span className="delivery-over">{formatBallLabel(ball)}<small>#{ball.seq}</small></span>
              <span className={`delivery-indicator ${deliveryClass(ball)}`}>{deliveryBadge(ball)}</span>
              <span className="timeline-copy"><strong>{deliveryDescription(ball)}</strong><span>{ball.commentary || "Commentary is being prepared from this delivery."}</span></span>
            </article>) : <div className="empty">Waiting for the first delivery.</div>}
          </div>
          {inningsBalls.length === 40 && <p className="feed-limit-note">Showing the latest 40 deliveries for this innings.</p>}
        </section>
      </div>

      <aside className="match-sidebar">
        <section id="predictions" className="card prediction-card anchor-section">
          <div className="card-heading"><div><span className="eyebrow">MAKE YOUR CALL</span><h2><Target size={18}/> Next-over prediction</h2></div></div>
          <p>Choose the total runs for over {prediction?.over || (Math.floor(score.legalBalls / 6) + 1)}.</p>
          {match.status === "live" && prediction?.status === "open" && <div className="prediction-window" role="timer" aria-live="polite">
            <span>Prediction window</span>
            <strong>{predictionCountdown > 0 ? `${predictionCountdown}s remaining` : "Locking..."}</strong>
          </div>}
          {user ? <div className="prediction-options">{["0-5", "6-10", "11+"].map(bucket =>
            <button key={bucket} disabled={predictionBusy || predictionLocked} aria-pressed={prediction?.prediction?.bucket === bucket}
              onClick={() => predict(bucket)}><strong>{bucket}</strong><span>runs</span>
            </button>
          )}</div> : <Link className="inline-link" to="/login">Sign in to make a prediction <ArrowRight size={15}/></Link>}
          {prediction?.prediction && <div className="prediction-result"><span>Your pick</span><strong>{prediction.prediction.bucket} runs</strong>
            {prediction.prediction.scored && <small>{prediction.prediction.points} points earned</small>}</div>}
          {prediction?.locked && !prediction?.prediction && <p className="inline-notice">This prediction window is locked.</p>}
          {match.status !== "live" && <p className="inline-notice">Predictions are available during a live innings.</p>}
          {user && prediction?.history?.length > 0 && <div className="prediction-history">
            <div className="prediction-history-header">
              <span>Your predictions</span>
              <strong>{prediction.totalPoints || 0}<small> pts</small></strong>
            </div>
            <ul className="prediction-history-list">
              {prediction.history.map(item => <li key={`${item.cycle}-${item.innings}-${item.over}`} className="prediction-history-item">
                <div className="prediction-history-meta">
                  <strong>{item.innings > 1 ? `Inn ${item.innings} · ` : ""}Over {item.over}</strong>
                  <span>Pick {item.bucket}{item.scored && item.actualRuns !== null ? ` · Actual ${item.actualRuns} (${item.actualBucket})` : ""}</span>
                </div>
                <div className="prediction-history-outcome">
                  <span className={`prediction-badge ${item.outcome}`}>{predictionOutcomeLabel(item.outcome)}</span>
                  <b>{item.scored ? `${item.points > 0 ? `+${item.points}` : "0"} pts` : "—"}</b>
                </div>
              </li>)}
            </ul>
          </div>}
        </section>

        <section id="leaderboard" className="card leaderboard-card anchor-section">
          <div className="card-heading"><div><span className="eyebrow">THIS CYCLE</span><h2><Trophy size={18}/> Leaderboard</h2></div></div>
          {leaderboard.length ? <ol className="leader-list">
            {leaderboard.slice(0, 10).map((row, index) => <li key={`${row.name}-${index}`}>
              <span className="leader-rank">{String(index + 1).padStart(2, "0")}</span><strong>{row.name}</strong><b>{row.points}<small> pts</small></b>
            </li>)}
          </ol> : <p className="empty compact-empty">Scores appear after a prediction is settled.</p>}
          <p className="sidebar-footnote">Rankings use the current match cycle.</p>
        </section>

        <section id="ask" className="card ask-card anchor-section">
          <div className="card-heading"><div><span className="eyebrow">MATCH ASSISTANT</span><h2><CircleHelp size={18}/> Ask the match</h2></div><Sparkles size={16} className="subtle-icon"/></div>
          <p>Ask about this innings, player figures or the latest over.</p>
          <div className="question-suggestions">
            {["Who is the top scorer?", "What is the run rate?", "How many runs in the last over?"].map(suggestion =>
              <button key={suggestion} type="button" onClick={() => setQuestion(suggestion)}>{suggestion}</button>
            )}
          </div>
          <form onSubmit={ask} className="ask-form">
            <label className="sr-only" htmlFor="match-question">Ask a question about the match</label>
            <input id="match-question" value={question} onChange={event => setQuestion(event.target.value)}
              placeholder="Ask about this match…" disabled={asking}/>
            <button disabled={asking || !question.trim()} aria-label="Ask question">{asking ? "…" : <Send size={16}/>}</button>
          </form>
          {answer && <p className="answer" role="status">{answer}</p>}
        </section>

        <section id="chat" className="card chat-card anchor-section">
          <div className="card-heading"><div><span className="eyebrow">MATCH ROOM</span><h2><MessageCircle size={18}/> Fan chat</h2></div>
            <span className="chat-count">{messages.length} / 50</span>
          </div>
          <div className="messages" aria-live="polite">
            {messages.length ? messages.map(message => <p key={message.id}><b>{message.name}</b><span>{message.text}</span></p>) :
              <div className="empty">No messages yet. Start the conversation.</div>}
          </div>
          {user ? <form onSubmit={sendChat} className="chat-form">
            <label className="sr-only" htmlFor="chat-message">Your message</label>
            <input id="chat-message" value={chatText} onChange={event => setChatText(event.target.value)}
              maxLength={500} placeholder="Write a message…" disabled={sendingChat}/>
            <button disabled={sendingChat || !chatText.trim()} aria-label="Send message"><Send size={16}/></button>
          </form> : <Link className="inline-link" to="/login">Sign in to join fan chat <ArrowRight size={15}/></Link>}
          <p className="sidebar-footnote"><Flag size={12}/> Messages are moderated before posting.</p>
        </section>
      </aside>
    </div>
  </main>;
}
