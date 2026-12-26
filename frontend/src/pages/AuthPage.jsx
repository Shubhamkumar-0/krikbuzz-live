import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Activity, ArrowLeft, Eye, EyeOff, ShieldCheck } from "lucide-react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import PhotoCredit from "../components/PhotoCredit";

export default function AuthPage({ mode }) {
  const signup = mode === "signup";
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const auth = useAuth();

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const { data } = await api.post(`/api/auth/${signup ? "signup" : "login"}`, form);
      auth.login(data.token, data.user);
      navigate("/match/demo");
    } catch (requestError) {
      setError(requestError.response?.data?.message ||
        (requestError.request ? "Could not reach the backend. Check your connection and try again." :
          requestError.message || "Unable to continue"));
    } finally {
      setLoading(false);
    }
  }

  return <main id="main-content" className="auth-page">
    <section className="auth-visual" aria-label="Krikbuzz Live">
      <Link className="brand auth-brand" to="/">
        <span className="brand-mark"><Activity size={19}/></span>
        <span className="brand-name">krikbuzz<span>.LIVE</span></span>
      </Link>
      <span className="auth-visual-label">YOUR MATCH. YOUR MOMENT.</span>
      <div className="auth-editorial">
        <h1>Every ball<br/>counts<span>.</span></h1>
        <p>Follow the action, share the moment, and make every over yours.</p>
      </div>
      <div className="auth-visual-footer"><span><ShieldCheck size={15}/> A demo match experience</span>
        <PhotoCredit/>
      </div>
    </section>
    <section className="auth-form-side">
      <div className="auth-form-wrap">
        <Link className="auth-back-link" to="/match/demo"><ArrowLeft size={15}/> Back to match centre</Link>
        <form className="auth-card" onSubmit={submit} aria-busy={loading}>
          <div className="auth-kicker"><ShieldCheck size={14}/> KRIKBUZZ ACCOUNT</div>
          <h2>{signup ? "Create your account" : "Welcome back"}</h2>
          <p className="auth-intro">{signup
            ? "Join the conversation and make predictions on the demo match."
            : "Sign in to make predictions and join the conversation."}</p>
          {signup && <label htmlFor="signup-name">Name
            <input id="signup-name" autoComplete="name" required maxLength={80}
              value={form.name} onChange={event => setForm({ ...form, name: event.target.value })}/>
          </label>}
          <label htmlFor="auth-email">Email address
            <input id="auth-email" autoComplete="email" required type="email"
              value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}/>
          </label>
          <label htmlFor="auth-password">Password
            <span className="password-field">
              <input id="auth-password" autoComplete={signup ? "new-password" : "current-password"}
                required type={showPassword ? "text" : "password"} minLength={6}
                value={form.password} onChange={event => setForm({ ...form, password: event.target.value })}/>
              <button type="button" className="password-toggle"
                onClick={() => setShowPassword(value => !value)}
                aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}
              </button>
            </span>
          </label>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="button button-primary auth-submit" disabled={loading}>
            {loading ? "Please wait…" : signup ? "Create account" : "Sign in"}
          </button>
          <div className="auth-switch">
            {signup ? "Already have an account?" : "New to Krikbuzz?"}{" "}
            <Link to={signup ? "/login" : "/signup"}>{signup ? "Sign in" : "Create an account"}</Link>
          </div>
          <p className="auth-footnote"><ShieldCheck size={14}/> Your credentials are used only to sign in to this application.</p>
        </form>
        <footer className="auth-footer">Krikbuzz Live <span>·</span> Demo match experience</footer>
      </div>
    </section>
  </main>;
}
