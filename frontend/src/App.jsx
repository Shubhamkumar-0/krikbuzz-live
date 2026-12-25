import { Navigate, Route, Routes, Link, NavLink } from "react-router-dom";
import { UserRound } from "lucide-react";
import { useAuth } from "./context/AuthContext";
import Home from "./pages/Home";
import AuthPage from "./pages/AuthPage";
import MatchPage from "./pages/MatchPage";
import LiveMatchPage from "./pages/LiveMatchPage";
import AdminPage from "./pages/AdminPage";

function Layout({ children }) {
  const { user, logout } = useAuth();
  return <div className="app-shell">
    <header className="topbar">
      <Link className="brand" to="/"><span className="brand-mark">K</span><b>KRIKBUZZ</b><em>LIVE</em></Link>
      <nav>
        <NavLink to="/" end>Today</NavLink>
        <NavLink to="/match/demo">Demo</NavLink>
        {user?.role === "admin" && <NavLink to="/admin">Admin</NavLink>}
      </nav>
      {user ? <button className="user-button" onClick={logout}><UserRound size={16}/>{user.name}</button> :
        <Link className="signin" to="/login">Sign in</Link>}
    </header>
    {children}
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
    <Route path="/live/:id" element={<LiveMatchPage/>}/>
    <Route path="/admin" element={<Protected admin><AdminPage/></Protected>}/>
  </Routes></Layout>;
}
