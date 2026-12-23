import { Link } from "react-router-dom";
import { Radio, Users, Trophy, MessageCircle } from "lucide-react";

export default function Home() {
  return <main>
    <section className="hero">
      <div className="live-pill"><span/> LIVE NOW</div>
      <h1>Cricket, in<br/><strong>every moment.</strong></h1>
      <p>Follow every ball, predict every over, and join thousands of fans in the match centre.</p>
      <Link className="primary-button" to="/match/demo">Enter live match <span>→</span></Link>
    </section>
    <section className="feature-grid">
      <article><Radio/><h3>Real-time centre</h3><p>Ball-by-ball action powered by live WebSockets.</p></article>
      <article><Trophy/><h3>Over predictions</h3><p>Call the next over and climb the live leaderboard.</p></article>
      <article><Users/><h3>Fan chat</h3><p>Celebrate, debate and react together.</p></article>
      <article><MessageCircle/><h3>Ask the Match</h3><p>Get factual answers grounded in live match data.</p></article>
    </section>
  </main>;
}
