export const BET_LEVELS = [0.4, 1, 2, 5, 10, 20, 50, 100];
export const MAX_CASCADE_STEPS = 100;
export const ROW_COUNT = 3;
export const REEL_COUNT = 5;

const SYMBOLS = {
  WILD: { weight: 3, payouts: { 3: 100, 4: 400, 5: 1500 } },
  SCATTER: { weight: 3, payouts: { 3: 40, 4: 150, 5: 500 } },
  CROWN: { weight: 5, payouts: { 3: 60, 4: 220, 5: 800 } },
  ORB: { weight: 6, payouts: { 3: 45, 4: 160, 5: 550 } },
  LOTUS: { weight: 7, payouts: { 3: 35, 4: 120, 5: 400 } },
  HOURGLASS: { weight: 8, payouts: { 3: 25, 4: 90, 5: 300 } },
  ACE: { weight: 10, payouts: { 3: 15, 4: 50, 5: 160 } },
  KING: { weight: 11, payouts: { 3: 12, 4: 40, 5: 130 } },
  QUEEN: { weight: 12, payouts: { 3: 10, 4: 30, 5: 100 } },
  JACK: { weight: 13, payouts: { 3: 8, 4: 25, 5: 80 } },
};

const PAYLINES = [
  { rows: [1, 1, 1, 1, 1], color: "#f3d299" },
  { rows: [0, 0, 0, 0, 0], color: "#38bdf8" },
  { rows: [2, 2, 2, 2, 2], color: "#fb7185" },
  { rows: [0, 1, 2, 1, 0], color: "#34d399" },
  { rows: [2, 1, 0, 1, 2], color: "#c084fc" },
  { rows: [0, 0, 1, 2, 2], color: "#fbbf24" },
  { rows: [2, 2, 1, 0, 0], color: "#60a5fa" },
  { rows: [1, 0, 0, 0, 1], color: "#f472b6" },
  { rows: [1, 2, 2, 2, 1], color: "#2dd4bf" },
  { rows: [0, 1, 1, 1, 0], color: "#a78bfa" },
  { rows: [2, 1, 1, 1, 2], color: "#facc15" },
  { rows: [1, 0, 1, 0, 1], color: "#4ade80" },
  { rows: [1, 2, 1, 2, 1], color: "#f87171" },
  { rows: [0, 1, 0, 1, 0], color: "#22d3ee" },
  { rows: [2, 1, 2, 1, 2], color: "#e879f9" },
  { rows: [1, 1, 0, 1, 1], color: "#fcd34d" },
  { rows: [1, 1, 2, 1, 1], color: "#93c5fd" },
  { rows: [0, 2, 0, 2, 0], color: "#fda4af" },
  { rows: [2, 0, 2, 0, 2], color: "#6ee7b7" },
  { rows: [0, 2, 2, 2, 0], color: "#d8b4fe" },
];

const WEIGHTED_SYMBOLS = Object.entries(SYMBOLS).flatMap(([symbol, data]) =>
  Array(data.weight).fill(symbol)
);

function roundCoins(amount) {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function randomSymbol(random) {
  const index = Math.floor(random() * WEIGHTED_SYMBOLS.length);
  return WEIGHTED_SYMBOLS[Math.min(index, WEIGHTED_SYMBOLS.length - 1)];
}

function createGrid(random) {
  return Array.from({ length: REEL_COUNT }, () =>
    Array.from({ length: ROW_COUNT }, () => randomSymbol(random))
  );
}

function getScatterCoords(grid) {
  const coords = [];
  for (let col = 0; col < REEL_COUNT; col++) {
    for (let row = 0; row < ROW_COUNT; row++) {
      if (grid[col][row] === "SCATTER") coords.push({ col, row });
    }
  }
  return coords;
}

export function evaluatePaylines(grid, lineBet, multiplier) {
  let stepWin = 0;
  const winningLines = [];
  const winningCoords = new Set();

  PAYLINES.forEach((line, lineIdx) => {
    let targetSymbol = null;
    let matchCount = 0;
    let hasWild = false;

    for (let col = 0; col < REEL_COUNT; col++) {
      const symbol = grid[col][line.rows[col]];
      if (symbol === "SCATTER") break;

      if (symbol === "WILD") {
        hasWild = true;
        matchCount++;
      } else if (targetSymbol === null) {
        targetSymbol = symbol;
        matchCount++;
      } else if (symbol === targetSymbol) {
        matchCount++;
      } else {
        break;
      }
    }

    if (targetSymbol === null && matchCount >= 3) targetSymbol = "WILD";
    if (!targetSymbol || matchCount < 3) return;

    const basePayout = SYMBOLS[targetSymbol].payouts[matchCount] || 0;
    const wildMultiplier = hasWild && targetSymbol !== "WILD" ? 2 : 1;
    const payout = roundCoins(
      basePayout * lineBet * wildMultiplier * multiplier
    );
    if (payout <= 0) return;

    stepWin = roundCoins(stepWin + payout);
    winningLines.push({
      lineIdx,
      rows: line.rows.slice(0, matchCount),
      color: line.color,
    });
    for (let col = 0; col < matchCount; col++) {
      winningCoords.add(`${col},${line.rows[col]}`);
    }
  });

  return {
    stepWin,
    winningLines,
    winningCoords: [...winningCoords],
  };
}

function tumbleGrid(grid, winningCoords, random) {
  return Array.from({ length: REEL_COUNT }, (_, col) => {
    const survivors = [];
    for (let row = 0; row < ROW_COUNT; row++) {
      if (!winningCoords.includes(`${col},${row}`)) survivors.push(grid[col][row]);
    }
    const freshCount = ROW_COUNT - survivors.length;
    const freshSymbols = Array.from({ length: freshCount }, () => randomSymbol(random));
    return [...freshSymbols, ...survivors];
  });
}

export function createRoundOutcome({
  bet,
  multiplier = 1,
  cascadeEnabled = true,
  isFreeSpin = false,
  random = Math.random,
}) {
  if (!BET_LEVELS.includes(bet)) throw new Error("Unsupported bet level.");
  if (!Number.isInteger(multiplier) || multiplier < 1 || multiplier > 2147483547) {
    throw new Error("Invalid round multiplier.");
  }

  const lineBet = bet / PAYLINES.length;
  let grid = createGrid(random);
  const scatterCoords = getScatterCoords(grid);
  const scatterCount = Math.min(scatterCoords.length, 5);
  const scatterWin = scatterCount >= 3
    ? roundCoins(SYMBOLS.SCATTER.payouts[scatterCount] * lineBet * multiplier)
    : 0;
  const awardedSpins = scatterCount >= 3
    ? (scatterCount === 3 ? 10 : scatterCount === 4 ? 15 : 20)
    : 0;
  let totalWin = scatterWin;
  let currentMultiplier = multiplier;
  let cascadeCount = 0;
  let cascadeLimitReached = false;
  const steps = [];

  while (true) {
    const lineResult = evaluatePaylines(grid, lineBet, currentMultiplier);
    const step = {
      grid,
      multiplier: currentMultiplier,
      scatterCoords: steps.length === 0 ? scatterCoords : [],
      scatterWin: steps.length === 0 ? scatterWin : 0,
      awardedSpins: steps.length === 0 ? awardedSpins : 0,
      winningLines: lineResult.winningLines,
      winningCoords: lineResult.winningCoords,
      stepWin: lineResult.stepWin,
    };

    totalWin = roundCoins(totalWin + lineResult.stepWin);
    steps.push(step);
    if (lineResult.stepWin <= 0 || !cascadeEnabled) break;

    if (cascadeCount >= MAX_CASCADE_STEPS) {
      cascadeLimitReached = true;
      break;
    }

    grid = tumbleGrid(grid, lineResult.winningCoords, random);
    step.nextGrid = grid;
    currentMultiplier++;
    cascadeCount++;
  }

  return {
    initialGrid: steps[0].grid,
    finalGrid: grid,
    isFreeSpin,
    awardedSpins,
    nextMultiplier: currentMultiplier,
    totalWin,
    steps,
    cascadeLimitReached,
  };
}

export function getPaylines() {
  return PAYLINES.map((line) => ({
    rows: [...line.rows],
    color: line.color,
  }));
}
