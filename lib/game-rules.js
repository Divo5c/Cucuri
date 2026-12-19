const { randomInt } = require("node:crypto");
const { Chess } = require("chess.js");
const DRAW_WORDS = [
  "Ampel", "Ananas", "Apfel", "Atlas", "Ballon", "Baumhaus", "Becher", "Biene", "Buch", "Bus",
  "Drachen", "Eule", "Fahrrad", "Feder", "Fisch", "Gitarre", "Globus", "Gummistiefel", "Handschuh",
  "Igel", "Kaktus", "Kamera", "Kanu", "Kirsche", "Koffer", "Komet", "Kreide", "Kuchen", "Lampe",
  "Magnet", "Mond", "Muschel", "Papagei", "Pinguin", "Pinsel", "Pizza", "Rakete", "Regenbogen",
  "Rucksack", "Schneemann", "Segelboot", "Stern", "Tiger", "Tomate", "Trommel", "Uhr", "Vulkan", "Zelt",
];
const COLORS = ["#111827", "#facc15", "#e45665", "#087ac1", "#25a55d", "#8b5cf6", "#f78f32", "#fff"];
const LENGTHS = [5, 4, 3, 3, 2];
const isCell = (value, limit) => Number.isInteger(value) && value >= 0 && value < limit;
const other = (index) => 1 - index;
const score = (state, winner, reason) => { state.result = { winner, reason }; };
const whoseTurn = (engine) => engine.turn() === "w" ? 0 : 1;
const position = (engine) => engine.fen().split(" ").slice(0, 4).join(" ");
const halfMoves = (engine) => Number(engine.fen().split(" ")[4]);
const normalize = (text) => text.normalize("NFC").trim().toLocaleLowerCase("de-DE").replace(/\s+/gu, " ");
const square = (input) => typeof input === "string" && /^[a-h][1-8]$/.test(input);

function lineGame(width, height, goal, gravity) {
  const coordinates = (row, column) => row >= 0 && row < height && column >= 0 && column < width ? row * width + column : -1;
  return {
    start: () => ({ board: Array(width * height).fill(null), turn: 0, last: null }),
    action(state, player, action, { cell }) {
      if (action !== "move" || player !== state.turn || !isCell(cell, gravity ? width : width * height)) return false;
      if (gravity) {
        while (cell + width < state.board.length && state.board[cell + width] === null) cell += width;
      }
      if (state.board[cell] !== null) return false;
      state.board[cell] = state.turn;
      state.last = cell;
      const row = Math.floor(cell / width), column = cell % width;
      for (const [dy, dx] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const run = [cell];
        for (const sign of [-1, 1]) for (let distance = 1; distance < goal; distance++) {
          const index = coordinates(row + dy * distance * sign, column + dx * distance * sign);
          if (state.board[index] !== player) break;
          run.push(index);
        }
        if (run.length >= goal) { state.line = run; score(state, player, "Reihe vollständig"); return true; }
      }
      if (state.board.every((piece) => piece !== null)) score(state, null, "Spielfeld voll");
      else state.turn = other(player);
      return true;
    },
    view: (state) => state,
  };
}

function shipCells(start, vertical, length) {
  if (!isCell(start, 100) || typeof vertical !== "boolean" ||
      (vertical ? Math.floor(start / 10) : start % 10) + length > 10) return null;
  return Array.from({ length }, (_, index) => start + index * (vertical ? 10 : 1));
}
function randomFleet() {
  const fleet = [];
  for (const length of LENGTHS) {
    const options = [];
    for (let cell = 0; cell < 100; cell++) for (const vertical of [false, true]) {
      const ship = shipCells(cell, vertical, length);
      if (ship && !ship.some((index) => fleet.some((otherShip) => otherShip.includes(index)))) options.push(ship);
    }
    if (!options.length) return randomFleet();
    fleet.push(options[randomInt(options.length)]);
  }
  return fleet;
}
const fleetReady = (fleet) => LENGTHS.every((_, index) => Array.isArray(fleet[index]));
function shotMarks(shots, fleet) {
  return shots.map((cell) => {
    const target = fleet.find((ship) => ship?.includes(cell));
    return { cell, mark: target ? (target.every((point) => shots.includes(point)) ? "sunk" : "hit") : "miss" };
  });
}
const ships = {
  start: () => ({ fleets: [[], []], ready: [false, false], shots: [[], []], turn: 0 }),
  action(state, player, action, input) {
    const ready = state.ready.every(Boolean);
    const fleet = state.fleets[player];
    if (!ready && !state.ready[player]) {
      if (action === "random") state.fleets[player] = randomFleet();
      else if (action === "place") {
        const { ship, cell, vertical } = input;
        if (!isCell(ship, LENGTHS.length)) return false;
        const cells = shipCells(cell, vertical, LENGTHS[ship]);
        if (!cells || fleet.some((otherShip, index) => index !== ship && otherShip?.some((point) => cells.includes(point)))) return false;
        fleet[ship] = cells;
      } else if (action === "confirmFleet" && fleetReady(fleet)) state.ready[player] = true;
      else return false;
      return true;
    }
    const enemy = state.fleets[other(player)];
    const shots = state.shots[player];
    if (!ready || action !== "fire" || state.turn !== player || !isCell(input.cell, 100) || shots.includes(input.cell)) return false;
    shots.push(input.cell);
    if (enemy.flat().every((cell) => shots.includes(cell))) score(state, player, "Alle Schiffe versenkt");
    else state.turn = other(player);
    return true;
  },
  view(state, player) {
    const remaining = (fleet, shots) => LENGTHS.length - fleet.filter((ship) => ship?.every((cell) => shots.includes(cell))).length;
    return { fleet: state.fleets[player], ready: state.ready, turn: state.turn,
      outgoing: shotMarks(state.shots[player], state.fleets[other(player)]),
      incoming: shotMarks(state.shots[other(player)], state.fleets[player]),
      remaining: [remaining(state.fleets[player], state.shots[other(player)]), remaining(state.fleets[other(player)], state.shots[player])],
      result: state.result };
  },
};

function chessTick(state, now) {
  if (!state.clocks || state.result) return false;
  const turn = whoseTurn(state.engine);
  if (state.clocks[turn] > now - state.startedAt) return false;
  state.clocks[turn] = 0;
  const enemyColor = turn === 0 ? "b" : "w";
  const opponentCanMate = state.engine.board().flat().some((piece) => piece?.color === enemyColor && piece.type !== "k");
  score(state, opponentCanMate ? other(turn) : null, "Zeit abgelaufen");
  return true;
}
const chess = {
  start({ minutes }, _count, now) {
    const engine = new Chess();
    return { engine, counts: new Map([[position(engine), 1]]), last: null, moves: [], captured: [],
      startedAt: now, clocks: minutes ? Array(2).fill(minutes * 60_000) : null };
  },
  tick: chessTick,
  action(state, player, action, input, now) {
    const { engine } = state;
    if (action === "resign") { score(state, other(player), "Aufgabe"); return true; }
    if (action === "offerDraw") {
      if (state.offer !== undefined) return false;
      state.offer = player;
      return true;
    }
    if (action === "acceptDraw" && state.offer === other(player)) { score(state, null, "Remis vereinbart"); return true; }
    if (action === "declineDraw" && state.offer === other(player)) { delete state.offer; return true; }
    if (player !== whoseTurn(engine)) return false;
    if (action !== "move" && action !== "claimDraw") return false;
    if (action === "claimDraw" && (engine.isThreefoldRepetition() || halfMoves(engine) >= 100)) {
      score(state, null, "Remis beansprucht");
      return true;
    }
    const { from, to, promotion = "q" } = input;
    if (!square(from) || !square(to) || !["q", "r", "b", "n"].includes(promotion)) return false;
    let move;
    try { move = engine.move({ from, to, promotion }); } catch { return false; }
    if (action === "claimDraw") {
      const valid = engine.isThreefoldRepetition() || halfMoves(engine) >= 100;
      engine.undo();
      if (valid) score(state, null, "Remis mit angekündigtem Zug");
      return valid;
    }
    if (state.clocks) state.clocks[player] = Math.max(0, state.clocks[player] - (now - state.startedAt));
    state.startedAt = now;
    if (state.offer === other(player)) delete state.offer;
    state.last = { from, to };
    state.moves.push(move.san);
    if (move.captured) state.captured.push({ color: player === 0 ? "b" : "w", type: move.captured });
    const current = position(engine);
    state.counts.set(current, (state.counts.get(current) || 0) + 1);
    if (engine.isCheckmate()) score(state, player, "Schachmatt");
    else if (engine.isStalemate()) score(state, null, "Patt");
    else if (engine.isInsufficientMaterial()) score(state, null, "Unzureichendes Material");
    else if (state.counts.get(current) >= 5) score(state, null, "Fünffache Stellungswiederholung");
    else if (halfMoves(engine) >= 150) score(state, null, "75-Züge-Regel");
    return true;
  },
  view(state, player, now) {
    const { engine } = state;
    const turn = whoseTurn(engine);
    const clocks = state.clocks?.map((value, index) =>
      Math.max(0, value - (index === turn && !state.result ? now - state.startedAt : 0)));
    const legal = turn === player && !state.result ? engine.moves({ verbose: true }).map(({ from, to, promotion }) => ({ from, to, promotion })) : [];
    return { board: engine.board(), legal, clocks, turn, check: engine.isCheck(), last: state.last, offer: state.offer,
      canClaim: player === turn && (engine.isThreefoldRepetition() || halfMoves(engine) >= 100),
      moves: state.moves, captured: state.captured, result: state.result };
  },
};

function nextDrawing(state, now) {
  state.round++;
  if (state.round >= state.scores.length * 2) {
    const high = Math.max(...state.scores);
    const first = state.scores.map((entry, index) => entry === high ? index : -1).filter((index) => index >= 0);
    score(state, first.length === 1 ? first[0] : null, "Alle Runden beendet");
    return;
  }
  const words = [...DRAW_WORDS];
  state.choices = Array.from({ length: 3 }, () => words.splice(randomInt(words.length), 1)[0]);
  state.drawer = state.round % state.scores.length;
  state.phase = "choose";
  state.word = "";
  state.deadline = now + 15_000;
  state.guessed = [];
  state.strokes = [];
  state.guesses = [];
}
function chooseDrawing(state, choice, now) {
  state.word = state.choices[choice];
  state.phase = "draw";
  state.deadline = now + state.seconds * 1000;
}
function reveal(state, now) { state.phase = "reveal"; state.deadline = now + 6500; }
const drawing = {
  start(settings, count, now) {
    const state = { scores: Array(count).fill(0), lastGuess: Array(count).fill(0), round: -1, ...settings };
    nextDrawing(state, now);
    return state;
  },
  tick(state, now) {
    if (state.result || state.deadline > now) return false;
    if (state.phase === "choose") chooseDrawing(state, 0, now);
    else if (state.phase === "draw") reveal(state, now);
    else nextDrawing(state, now);
    return true;
  },
  action(state, player, action, input, now) {
    if (state.drawer === player) {
      if (state.phase === "choose" && action === "choose" && isCell(input.choice, 3)) {
        chooseDrawing(state, input.choice, now); return true;
      }
      if (state.phase !== "draw") return false;
      if (action === "undo" && state.strokes.length) { state.strokes.pop(); return true; }
      if (action === "clear") { state.strokes.length = 0; return true; }
      const { points, color, size } = input;
      if (action !== "stroke" || state.strokes.length >= 420 || !COLORS.includes(color) || ![3, 7, 14].includes(size) ||
        !Array.isArray(points) || points.length < 2 || points.length > 32 ||
        points.some((point) => !Array.isArray(point) || point.length !== 2 || point.some((value) => !isCell(value, 1001)))) return false;
      state.strokes.push({ color, size, points });
      return true;
    }
    const { text } = input;
    if (state.phase !== "draw" || action !== "guess" || typeof text !== "string" || !text.trim() ||
      text.length > 60 || state.guessed.includes(player) || now - state.lastGuess[player] < 1400) return false;
    state.lastGuess[player] = now;
    if (normalize(text) === normalize(state.word)) {
      state.guessed.push(player);
      state.scores[player] += 40 + Math.ceil(60 * (state.deadline - now) / (state.seconds * 1000));
      state.scores[state.drawer] += 25;
      if (state.guessed.length === state.scores.length - 1) reveal(state, now);
    } else {
      state.guesses.push({ player, text: text.trim() });
      if (state.guesses.length > 16) state.guesses.shift();
    }
    return true;
  },
  view(state, player, now) {
    const { scores, drawer, phase, deadline, guessed, guesses, strokes, round, result } = state;
    const own = player === drawer;
    return { scores, drawer, phase, deadline, guessed, guesses, strokes, round, result,
      rounds: scores.length * 2, wordLength: phase === "draw" ? [...state.word].length : 0,
      choices: own && phase === "choose" ? state.choices : undefined,
      word: own || phase === "reveal" || result ? state.word : undefined,
      hint: !own && state.hints && phase === "draw" && deadline - now < state.seconds * 500 ?
        Array.from(state.word, (char, index) => index === 0 ? char : "_").join(" ") : undefined };
  },
};

const RULES = { ttt: lineGame(3, 3, 3, false), four: lineGame(7, 6, 4, true), ships, chess, drawing };
module.exports = { RULES, LENGTHS, COLORS };
