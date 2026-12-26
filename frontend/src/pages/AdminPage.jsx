import { useState } from "react";
import { Activity, Play, ShieldCheck } from "lucide-react";
import api from "../services/api";

export default function AdminPage() {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function trigger() {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try {
      await api.post("/api/matches/demo/simulate");
      setStatus("A demo delivery was generated.");
    } catch (error) {
      setStatus(error.response?.data?.message || "Could not trigger the simulator.");
    } finally {
      setBusy(false);
    }
  }

  return <main id="main-content" className="admin-page">
    <div className="page-heading">
      <span className="eyebrow"><ShieldCheck size={14}/> ADMIN TOOLS</span>
      <h1>Demo simulator</h1>
      <p>Manage the synthetic match experience. The simulator also runs automatically.</p>
    </div>
    <article className="card admin-control-card">
      <div className="admin-control-icon"><Activity size={21}/></div>
      <div><h2>India vs Australia demo</h2><p>Generate one delivery for the demo match without changing any real-world data.</p></div>
      <button className="button button-primary" onClick={trigger} disabled={busy}>
        <Play size={16}/>{busy ? "Generating…" : "Generate delivery"}
      </button>
      {status && <p className="status-line" role="status">{status}</p>}
    </article>
  </main>;
}
