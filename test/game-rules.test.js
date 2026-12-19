const assert = require("node:assert/strict");
const test = require("node:test");
const { RULES, LENGTHS } = require("../lib/game-rules");
const start = (type, options = {}) => RULES[type].start(options, 2, 1000);
const action = (type, state, player, step, data = {}, now = 1000) => {
  if (state.result) return false;
  return RULES[type].action(state, player, step, data, now);
};

test("8D Tic-Tac-Toe: Zugreihenfolge, unzulässige Züge, Gewinn und Remis", () => {
  const first = start("ttt");
  assert.equal(action("ttt", first, 1, "move", { cell: 0 }), false);
  [0, 3, 1, 4, 2].forEach((cell, index) => assert.equal(action("ttt", first, index % 2, "move", { cell }), true));
  assert.equal(first.result.winner, 0);
  assert.equal(action("ttt", first, 1, "move", { cell: 8 }), false);
  const draw = start("ttt");
  [0, 1, 2, 4, 3, 5, 7, 6, 8].forEach((cell, index) => assert.equal(action("ttt", draw, index % 2, "move", { cell }), true));
  assert.equal(draw.result.winner, null);
});

test("8D Vier gewinnt: Schwerkraft, volle Spalte, vier Gewinnrichtungen und Remis", () => {
  const state = start("four");
  [0, 1, 1, 2, 5, 2, 2, 3, 5, 3, 6, 3, 3].forEach((cell, index) => {
    assert.ok(action("four", state, index % 2, "move", { cell }));
  });
  assert.equal(state.result.winner, 0);
  assert.deepEqual(state.line.slice().sort((a, b) => a - b), [24, 30, 36, 42].map((cell) => cell - 7));
  const full = start("four");
  for (let index = 0; index < 6; index++) assert.ok(action("four", full, index % 2, "move", { cell: 0 }));
  assert.equal(action("four", full, 0, "move", { cell: 0 }), false);
  for (const sequence of [
    [0, 1, 0, 1, 0, 1, 0],
    [0, 0, 1, 1, 2, 2, 3],
    [6, 5, 5, 4, 1, 4, 4, 3, 1, 3, 0, 3, 3],
  ]) {
    const round = start("four");
    sequence.forEach((cell, index) => assert.ok(action("four", round, index % 2, "move", { cell })));
    assert.equal(round.result.winner, 0);
    assert.equal(round.line.length, 4);
  }
  const draw = start("four");
  [1, 4, 1, 3, 5, 0, 3, 4, 6, 0, 5, 6, 1, 6, 5, 1, 3, 0, 2, 5, 0, 0, 2, 3, 4, 0, 6, 5, 6, 2, 5, 1, 6, 1, 2, 4, 2, 3, 4, 2, 3, 4]
    .forEach((cell, index) => assert.ok(action("four", draw, index % 2, "move", { cell })));
  assert.equal(draw.result.winner, null);
});

test("8D Schiffe versenken: Platzierung, Geheimhaltung, versenkte Flotte", () => {
  const state = start("ships");
  assert.equal(action("ships", state, 0, "place", { ship: 0, cell: 9, vertical: false }), false);
  assert.ok(action("ships", state, 0, "place", { ship: 0, cell: 0, vertical: false }));
  assert.equal(action("ships", state, 0, "place", { ship: 1, cell: 1, vertical: true }), false);
  for (const seat of [0, 1]) {
    assert.ok(action("ships", state, seat, "random"));
    assert.ok(action("ships", state, seat, "confirmFleet"));
    assert.deepEqual(state.fleets[seat].map((ship) => ship.length), LENGTHS);
  }
  assert.equal(Object.hasOwn(RULES.ships.view(state, 1), "fleets"), false);
  const misses = Array.from({ length: 100 }, (_, cell) => cell).filter((cell) => !state.fleets[0].flat().includes(cell));
  state.fleets[1].flat().forEach((cell, index, targets) => {
    assert.ok(action("ships", state, 0, "fire", { cell }));
    if (index < targets.length - 1) {
      assert.equal(action("ships", state, 1, "fire", { cell: misses[index - 1] }), false);
      assert.ok(action("ships", state, 1, "fire", { cell: misses[index] }));
    }
  });
  assert.equal(state.result.winner, 0);
  assert.ok(RULES.ships.view(state, 0).outgoing.every(({ mark }) => mark === "sunk"));
});

test("8D Schach: Rochade, En passant, Unterverwandlung, Matt, Patt, Wiederholung und Bedenkzeit", () => {
  const chess = (fen) => {
    const state = start("chess", { minutes: 0 });
    if (fen) state.engine.load(fen);
    return state;
  };
  const go = (state, seat, from, to, promotion) => action("chess", state, seat, "move", { from, to, promotion });
  const castle = chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  assert.ok(go(castle, 0, "e1", "g1"));
  assert.equal(castle.engine.get("f1").type, "r");
  const enPassant = chess("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  assert.ok(go(enPassant, 0, "e5", "d6"));
  assert.equal(enPassant.engine.get("d5"), undefined);
  const promotion = chess("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
  assert.ok(go(promotion, 0, "a7", "a8", "n"));
  assert.equal(promotion.engine.get("a8").type, "n");
  assert.equal(promotion.result.reason, "Unzureichendes Material");
  const mate = chess();
  for (const [seat, from, to] of [[0, "f2", "f3"], [1, "e7", "e5"], [0, "g2", "g4"], [1, "d8", "h4"]]) assert.ok(go(mate, seat, from, to));
  assert.equal(mate.result.reason, "Schachmatt");
  const stalemate = chess("7k/5K2/4Q3/8/8/8/8/8 w - - 0 1");
  assert.ok(go(stalemate, 0, "e6", "g6"));
  assert.equal(stalemate.result.reason, "Patt");
  const cycles = chess();
  for (let round = 0; round < 4; round++) {
    for (const [seat, from, to] of [[0, "g1", "f3"], [1, "g8", "f6"], [0, "f3", "g1"], [1, "f6", "g8"]]) assert.ok(go(cycles, seat, from, to));
    if (round === 1) assert.equal(RULES.chess.view(cycles, 0, 1000).canClaim, true);
  }
  assert.equal(cycles.result.reason, "Fünffache Stellungswiederholung");
  const fifty = chess("4k3/8/8/8/8/8/8/R3K3 w - - 100 1");
  assert.ok(action("chess", fifty, 0, "claimDraw"));
  const seventyFive = chess("4k3/8/8/8/8/8/8/R3K3 w - - 149 1");
  assert.ok(go(seventyFive, 0, "a1", "a2"));
  assert.equal(seventyFive.result.reason, "75-Züge-Regel");
  const timed = start("chess", { minutes: 5 });
  assert.equal(RULES.chess.tick(timed, 300999), false);
  assert.equal(RULES.chess.tick(timed, 301000), true);
  assert.equal(timed.result.winner, 1);
});

test("8D Zeichnen & Raten: privates Wort, Punkte, Rundenwechsel, Begrenzungen", () => {
  const state = start("drawing", { seconds: 45, hints: false });
  assert.equal(RULES.drawing.view(state, 1, 1000).choices, undefined);
  assert.equal(action("drawing", state, 1, "choose", { choice: 1 }), false);
  assert.equal(action("drawing", state, 0, "choose", { choice: 1 }), true);
  assert.equal(action("drawing", state, 1, "stroke", { color: "#111827", size: 3, points: [[0, 0], [1, 1]] }), false);
  assert.equal(action("drawing", state, 0, "stroke", { color: "#111827", size: 3, points: [[0, 0], [1, 1]] }), true);
  assert.equal(RULES.drawing.view(state, 1, 1000).word, undefined);
  assert.ok(action("drawing", state, 1, "guess", { text: " " + state.word.toUpperCase() + "  " }, 3000));
  assert.equal(state.guesses.length, 0);
  assert.equal(state.phase, "reveal");
  assert.ok(state.scores.every((score) => score > 0));
  assert.ok(RULES.drawing.tick(state, 9500));
  assert.equal(state.drawer, 1);
});
