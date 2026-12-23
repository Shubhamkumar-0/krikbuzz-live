export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function calculateScore(balls) {
  const totals = { runs: 0, wickets: 0, legalBalls: 0, extras: 0 };
  for (const ball of balls) {
    totals.runs += Number(ball.runs || 0) + Number(ball.extras || 0);
    totals.wickets += ball.wicket ? 1 : 0;
    totals.legalBalls += ball.legal ? 1 : 0;
    totals.extras += Number(ball.extras || 0);
  }
  return {
    ...totals,
    overs: formatOvers(totals.legalBalls),
    runRate: totals.legalBalls ? (totals.runs * 6 / totals.legalBalls).toFixed(2) : "0.00"
  };
}

export function predictionPoints(predictedBucket, actualBucket) {
  const buckets = ["0-5", "6-10", "11+"];
  const distance = Math.abs(buckets.indexOf(predictedBucket) - buckets.indexOf(actualBucket));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

export function bucketRuns(runs) {
  return runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
}
