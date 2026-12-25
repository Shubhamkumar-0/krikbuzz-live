import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";

export default function AuthPage({ mode }) {
  const signup = mode === "signup";
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const auth = useAuth();
  async function submit(event) {
    event.preventDefault();
    setLoading(true); setError("");
    try {
      const { data } = await api.post(`/api/auth/${signup ? "signup" : "login"}`, form);
      auth.login(data.token, data.user);
      navigate("/match/demo");
    } catch (e) {
      setError(e.response?.data?.message ||
        (e.request ? "Could not reach the backend. Make sure the server is running, then try again." :
          e.message || "Unable to continue"));
    }
    finally { setLoading(false); }
  }
  return <main className="auth-page"><form className="auth-card" onSubmit={submit} aria-busy={loading}>
    <div className="brand centered"><span className="brand-mark">K</span><b>KRIKBUZZ</b></div>
    <h2>{signup ? "Create your account" : "Welcome back"}</h2>
    <p>{signup ? "Join the live cricket community" : "Sign in to predict and chat"}</p>
    {signup && <label htmlFor="signup-name">Name<input id="signup-name" autoComplete="name" required value={form.name} onChange={e => setForm({...form, name:e.target.value})}/></label>}
    <label htmlFor="auth-email">Email<input id="auth-email" autoComplete="email" required type="email" value={form.email} onChange={e => setForm({...form, email:e.target.value})}/></label>
    <label htmlFor="auth-password">Password<input id="auth-password" autoComplete={signup ? "new-password" : "current-password"} required type="password" minLength={6} value={form.password} onChange={e => setForm({...form, password:e.target.value})}/></label>
    {error && <div className="error" role="alert">{error}</div>}
    <button className="primary-button" disabled={loading}>{loading ? "Please wait..." : signup ? "Create account" : "Sign in"}</button>
    <div className="auth-switch">{signup ? "Already have an account?" : "New to Krikbuzz?"} <Link to={signup ? "/login" : "/signup"}>{signup ? "Sign in" : "Create account"}</Link></div>
  </form></main>;
}
