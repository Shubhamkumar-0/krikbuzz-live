function providerConfig() {
  const provider = process.env.AI_PROVIDER === "openrouter" ? "openrouter" : "groq";
  return {
    endpoint: provider === "openrouter"
      ? "https://openrouter.ai/api/v1/chat/completions"
      : "https://api.groq.com/openai/v1/chat/completions",
    model: process.env.AI_MODEL || "llama-3.1-8b-instant"
  };
}

function factualCommentaryChoices(ball) {
  const runs = Number(ball.runs || 0) + Number(ball.extras || 0);
  const summary = `${runs} run${runs === 1 ? "" : "s"}`;
  const wicket = ball.wicket ? " and a wicket" : "";
  const legality = ball.legal === false ? `; ${ball.extraType || "extra"} delivery` : "";
  const choices = [
    `${summary}${wicket} from the delivery${legality}.`,
    `This delivery adds ${summary}${wicket}${legality}.`
  ];
  if (ball.striker && ball.wicket) {
    choices.push(`${ball.striker} is out (${ball.wicketType || "wicket"}).`);
  } else if (ball.bowler && ball.extraType === "wide") {
    choices.push(`${ball.bowler} bowls a wide; ${summary} added.`);
  } else if (["bye", "leg-bye"].includes(ball.extraType)) {
    choices.push(`${summary} added as ${ball.extraType}.`);
  } else if (ball.striker && ball.bowler) {
    choices.push(`${ball.striker} scores ${Number(ball.runs || 0)} run${Number(ball.runs || 0) === 1 ? "" : "s"} off ${ball.bowler}.`);
  }
  return choices;
}

export async function generateBallCommentary(ball) {
  const key = process.env.AI_API_KEY;
  const choices = factualCommentaryChoices(ball);
  const fallback = choices[0];
  if (!key) return fallback;
  try {
    const { endpoint, model } = providerConfig();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Choose exactly one supplied factual commentary line. Do not add information or alter the wording. Return only that line." },
          { role: "user", content: JSON.stringify({ ball, allowedLines: choices }) }
        ],
        temperature: 0,
        max_tokens: 60
      }),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return fallback;
    const data = await response.json();
    const commentary = data.choices?.[0]?.message?.content?.trim();
    return choices.includes(commentary) ? commentary : fallback;
  } catch {
    return fallback;
  }
}

export async function generateGroundedAnswer(question, storedAnswer) {
  const key = process.env.AI_API_KEY;
  if (!key) return storedAnswer;
  const allowedAnswers = [storedAnswer, `The stored match data shows: ${storedAnswer}`];
  try {
    const { endpoint, model } = providerConfig();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "Answer only by selecting one supplied answer. Do not add, infer, or change any statistic. If neither answer works, return the first answer exactly." },
          { role: "user", content: JSON.stringify({ question, allowedAnswers }) }
        ],
        temperature: 0,
        max_tokens: 80
      }),
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return storedAnswer;
    const data = await response.json();
    const answer = data.choices?.[0]?.message?.content?.trim();
    return allowedAnswers.includes(answer) ? answer : storedAnswer;
  } catch {
    return storedAnswer;
  }
}

export async function moderateText(text) {
  const blockedWords = /\b(?:idiot|stupid|hate|damn|abuse|kill)\b/i;
  if (blockedWords.test(text)) return { approved: false, reason: "Message violates chat guidelines" };
  const key = process.env.AI_API_KEY;
  if (!key) return { approved: true };
  const { endpoint, model } = providerConfig();
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: 'Moderate fan chat. Return only JSON: {"approved":true|false,"reason":"..."}. Reject abusive or harassing content.' },
        { role: "user", content: text }
      ],
      temperature: 0,
      max_tokens: 50
    }),
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error(`AI moderation provider returned HTTP ${response.status}`);
  const data = await response.json();
  const result = JSON.parse(data.choices?.[0]?.message?.content || "");
  if (typeof result.approved !== "boolean") throw new Error("AI moderation provider returned an invalid response");
  return { approved: result.approved, reason: result.reason };
}
