import assert from "node:assert/strict";
import test from "node:test";
import {
  createRoundOutcome,
  evaluatePaylines,
  MAX_CASCADE_STEPS,
} from "./slot-engine.mjs";

test("evaluates a left-to-right crown line at the configured line bet", () => {
  const grid = Array.from({ length: 5 }, () => ["ACE", "ACE", "ACE"]);
  grid[0][1] = "CROWN";
  grid[1][1] = "CROWN";
  grid[2][1] = "CROWN";
  grid[3][1] = "JACK";

  const result = evaluatePaylines(grid, 0.1, 1);
  const middleLine = result.winningLines.find((line) => line.lineIdx === 0);

  assert.ok(middleLine);
  assert.equal(result.stepWin, 86);
  assert.deepEqual(middleLine.rows, [1, 1, 1]);
  assert.ok(result.winningCoords.includes("2,1"));
});

test("applies the wild substitution boost to matching symbols", () => {
  const grid = [
    ["JACK", "WILD", "QUEEN"],
    ["JACK", "ACE", "QUEEN"],
    ["QUEEN", "ACE", "JACK"],
    ["ACE", "ACE", "QUEEN"],
    ["QUEEN", "ACE", "JACK"],
  ];

  const result = evaluatePaylines(grid, 0.1, 1);
  assert.equal(result.stepWin, 32);
  assert.deepEqual(result.winningLines.map((line) => line.lineIdx), [0]);
});

test("awards the maximum scatter payout and free spins for five or more portals", () => {
  const result = createRoundOutcome({
    bet: 2,
    random: () => 0.045,
  });

  assert.equal(result.awardedSpins, 20);
  assert.equal(result.steps[0].scatterCoords.length, 15);
  assert.equal(result.steps[0].scatterWin, 50);
  assert.equal(result.totalWin, 50);
});

test("carries authoritative free-spin state into the round outcome", () => {
  const result = createRoundOutcome({
    bet: 1,
    isFreeSpin: true,
    cascadeEnabled: false,
    random: () => 0.5,
  });

  assert.equal(result.isFreeSpin, true);
});

test("caps consecutive cascades at the configured server safety limit", () => {
  const result = createRoundOutcome({
    bet: 0.4,
    random: () => 0,
  });

  assert.equal(result.cascadeLimitReached, true);
  assert.equal(result.steps.length, MAX_CASCADE_STEPS + 1);
});

test("honors the cascade setting included in a paid-spin request", () => {
  const result = createRoundOutcome({
    bet: 0.4,
    cascadeEnabled: false,
    random: () => 0,
  });

  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].nextGrid, undefined);
});

test("rejects bets that are not configured", () => {
  assert.throws(() => createRoundOutcome({ bet: 3 }), /Unsupported bet level/);
});
