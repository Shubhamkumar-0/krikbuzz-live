import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import {
  Activity, BarChart3, ClipboardList, LogOut, MessageCircle, Moon,
  Radio, Sparkles, Sun, Trophy, UserRound
} from "lucide-react";
import { useAuth } from "./context/AuthContext";
import Home from "./pages/Home";
import AuthPage from "./pages/AuthPage";
import MatchPage from "./pages/MatchPage";
import AdminPage from "./pages/AdminPage";

const navigation = [
  { label: "Matches", to: "/", icon: BarChart3, key: "matches" },
  { label: "Live match", to: "/match/demo", icon: Radio, key: "live" },
  { label: "Scorecard", to: "/match/demo#scorecard", icon: ClipboardList, key: "scorecard" },
  { label: "Predictions", to: "/match/demo#predictions", icon: Activity, key: "predictions" },
  { label: "Leaderboard", to: "/match/demo#leaderboard", icon: Trophy, key: "leaderboard" },
  { label: "Fan chat", to: "/match/demo#chat", icon: MessageCircle, key: "chat" },
  { label: "Ask the match", to: "/match/demo#ask", icon: Sparkles, key: "ask" }
];

function activeSection(location) {
  if (location.pathname === "/") return "matches";
  if (location.pathname !== "/match/demo") return "";
  return ({
    "#scorecard": "scorecard",
    "#predictions": "predictions",
    "#leaderboard": "leaderboard",
    "#chat": "chat",
    "#ask": "ask"
  })[location.hash] || "live";
}

function Layout({ children }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const isAuthPage = location.pathname === "/login" || location.pathname === "/signup";
  const [theme, setTheme] = useState(() => localStorage.getItem("krikbuzz_theme") || "light");
  const selected = activeSection(location);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("krikbuzz_theme", theme);
  }, [theme]);

  if (isAuthPage) return <div className="app-shell auth-shell">{children}</div>;

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="topbar">
      <Link className="brand" to="/" aria-label="Krikbuzz Live home">
        <span className="brand-mark"><Activity size={19}/></span>
        <span className="brand-name">krikbuzz<span>.LIVE</span></span>
      </Link>
      <nav className="desktop-nav" aria-label="Main navigation">
        {navigation.map(({ label, to, icon: Icon, key }) =>
          <Link
            key={key}
            to={to}
            className={selected === key ? "active" : ""}
            aria-current={selected === key ? "page" : undefined}
          ><Icon size={15}/><span>{label}</span></Link>
        )}
      </nav>
      <div className="header-actions">
        <button
          className="icon-button theme-toggle"
          type="button"
          onClick={() => setTheme(current => current === "dark" ? "light" : "dark")}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
        >{theme === "dark" ? <Sun size={17}/> : <Moon size={17}/>}</button>
        {user ? <div className="account-actions">
          <span className="account-name"><span className="avatar"><UserRound size={15}/></span>{user.name}</span>
          {user.role === "admin" && <Link className="admin-link" to="/admin">Admin</Link>}
          <button className="signout-button" type="button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={16}/></button>
        </div> : <Link className="signin" to="/login"><UserRound size={15}/><span>Sign in</span></Link>}
      </div>
    </header>
    {children}
    <nav className="mobile-nav" aria-label="Match navigation">
      {navigation.filter(item => ["matches", "live", "predictions", "chat"].includes(item.key)).map(({ label, to, icon: Icon, key }) =>
        <Link key={key} to={to} className={selected === key ? "active" : ""} aria-current={selected === key ? "page" : undefined}>
          <Icon size={19}/><span>{label}</span>
        </Link>
      )}
    </nav>
  </div>;
}

function Protected({ children, admin = false }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== "admin") return <Navigate to="/match/demo" replace />;
  return children;
}

export default function App() {
  return <Layout><Routes>
    <Route path="/" element={<Home/>}/>
    <Route path="/login" element={<AuthPage mode="login"/>}/>
    <Route path="/signup" element={<AuthPage mode="signup"/>}/>
    <Route path="/match/:id" element={<MatchPage/>}/>
    <Route path="/admin" element={<Protected admin><AdminPage/></Protected>}/>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes></Layout>;
}
