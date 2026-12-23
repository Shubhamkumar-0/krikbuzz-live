import { useState } from "react";
import api from "../services/api";

export default function AdminPage() {
  const [status, setStatus] = useState("");
  async function trigger() {
    try { await api.post("/api/matches/demo/simulate"); setStatus("One demo ball generated."); }
    catch (e) { setStatus(e.response?.data?.message || "Could not trigger simulator"); }
  }
  return <main className="admin-page"><h1>Admin control centre</h1><article className="card">
    <h2>Demo match simulator</h2><p>The simulator runs automatically every 3 seconds.</p>
    <button className="primary-button" onClick={trigger}>Generate ball now</button>{status && <p className="status-line">{status}</p>}
  </article></main>;
}
