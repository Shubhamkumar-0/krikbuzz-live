const safeFallback = (ball) => {
  if (ball.wicket) return "The batting side loses a wicket.";
  if (ball.extraType !== "none") return `${ball.extraType} conceded.`;
  if (ball.runs === 6) return "That is sent all the way for six!";
  if (ball.runs === 4) return "A well-timed boundary.";
  if (ball.runs === 0) return "No run from that delivery.";
  return `${ball.runs} run${ball.runs === 1 ? "" : "s"} from the ball.`;
};

export async function generateBallCommentary(ball) {
  const key = process.env.AI_API_KEY;
  if (!key) return safeFallback(ball);
  try {
    const endpoint = process.env.AI_PROVIDER === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.groq.com/openai/v1/chat/completions";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "llama-3.1-8b-instant",
        messages: [
          { role: "system", content: "Write one factual cricket commentary line using only supplied ball facts. Never invent scores or player names." },
          { role: "user", content: JSON.stringify(ball) }
        ],
        temperature: 0.7,
        max_tokens: 60
      })
    });
    if (!response.ok) return safeFallback(ball);
    const data = await response.json();
    return data.choices?.[0]?.message?.content?.trim() || safeFallback(ball);
  } catch {
    return safeFallback(ball);
  }
}

export async function moderateText(text) {
  const blockedWords = /\b(?:idiot|stupid|hate|damn|abuse|kill)\b/i;
  if (blockedWords.test(text)) return { approved: false, reason: "Message violates chat guidelines" };
  const key = process.env.AI_API_KEY;
  if (!key) return { approved: true };
  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "llama-3.1-8b-instant",
        messages: [
          { role: "system", content: 'Return only JSON: {"approved":true|false,"reason":"..."}. Detect harassment or abusive content.' },
          { role: "user", content: text }
        ],
        temperature: 0,
        max_tokens: 50
      })
    });
    if (!response.ok) return { approved: true };
    const data = await response.json();
    return JSON.parse(data.choices?.[0]?.message?.content || '{"approved":true}');
  } catch {
    return { approved: true };
  }
}
