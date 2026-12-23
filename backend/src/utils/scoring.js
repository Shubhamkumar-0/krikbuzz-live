export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function calculateScore(balls) {
  const totals = { runs: 0, wickets: 0, legalBalls: 0, extras: 0 };
  for (const ball of balls) {
    totals.runs += ball.runs + ball.extras;
    totals.wickets += ball.wicket ? 1 : 0;
    totals.legalBalls += ball.legal ? 1 : 0;
    totals.extras += ball.extras;
  }
  return {
    ...totals,
    overs: formatOvers(totals.legalBalls),
    runRate: totals.legalBalls ? (totals.runs * 6 / totals.legalBalls).toFixed(2) : "0.00"
  };
}
