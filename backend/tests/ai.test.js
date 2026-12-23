import test from "node:test";
import assert from "node:assert/strict";
import { generateBallCommentary, generateGroundedAnswer, moderateText } from "../src/services/ai.js";

const originalKey = process.env.AI_API_KEY;
const originalProvider = process.env.AI_PROVIDER;
const originalFetch = globalThis.fetch;

test("commentary uses only facts present in the delivery", async () => {
  delete process.env.AI_API_KEY;
  const commentary = await generateBallCommentary({
    runs: 4, extras: 0, wicket: false, legal: true, extraType: "none"
  });
  assert.equal(commentary, "4 runs from the delivery.");
});

test("commentary rejects model output outside the supplied factual line", async () => {
  process.env.AI_API_KEY = "test-key";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "The batter hit a magnificent cover drive for four." } }]
  }), { status: 200 });
  const commentary = await generateBallCommentary({
    runs: 4, extras: 0, wicket: false, legal: true, extraType: "none"
  });
  assert.equal(commentary, "4 runs from the delivery.");
});

test("commentary can use an alternate line constrained to the same ball facts", async () => {
  process.env.AI_API_KEY = "test-key";
  globalThis.fetch = async (_url, options) => {
    const prompt = JSON.parse(options.body);
    const { allowedLines } = JSON.parse(prompt.messages[1].content);
    return new Response(JSON.stringify({
      choices: [{ message: { content: allowedLines[1] } }]
    }), { status: 200 });
  };
  const commentary = await generateBallCommentary({
    runs: 4, extras: 0, wicket: false, legal: true, extraType: "none"
  });
  assert.equal(commentary, "This delivery adds 4 runs.");
});

test("Ask the Match accepts only an answer derived from stored data", async () => {
  process.env.AI_API_KEY = "test-key";
  globalThis.fetch = async (_url, options) => {
    const prompt = JSON.parse(options.body);
    const { allowedAnswers } = JSON.parse(prompt.messages[1].content);
    return new Response(JSON.stringify({
      choices: [{ message: { content: allowedAnswers[1] } }]
    }), { status: 200 });
  };
  const answer = await generateGroundedAnswer("What is the score?", "The current score is 12/1 in 2.0 overs.");
  assert.equal(answer, "The stored match data shows: The current score is 12/1 in 2.0 overs.");

  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "India are 12/1 and will win comfortably." } }]
  }), { status: 200 });
  assert.equal(await generateGroundedAnswer("Who will win?", "Refusal"), "Refusal");
});

test("moderation rejects abusive content and reports provider failures", async () => {
  process.env.AI_API_KEY = "test-key";
  const abusive = await moderateText("You are an idiot");
  assert.equal(abusive.approved, false);

  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"approved":false,"reason":"Harassment"}' } }]
  }), { status: 200 });
  assert.deepEqual(await moderateText("Please be respectful"), {
    approved: false, reason: "Harassment"
  });

  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  await assert.rejects(moderateText("A normal message"), /HTTP 503/);
});

test("moderation rejects malformed provider responses", async () => {
  process.env.AI_API_KEY = "test-key";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "not json" } }]
  }), { status: 200 });
  await assert.rejects(moderateText("A normal message"));
});

test.after(() => {
  if (originalKey === undefined) delete process.env.AI_API_KEY;
  else process.env.AI_API_KEY = originalKey;
  if (originalProvider === undefined) delete process.env.AI_PROVIDER;
  else process.env.AI_PROVIDER = originalProvider;
  globalThis.fetch = originalFetch;
});
