"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Cards = require("../js/card.js");
const Engine = require("../js/engine.js");
const Rng = require("../js/rng.js");
const Helpers = require("./helpers.js");

function card(rank, suit) {
    return Cards.createCard(rank, suit);
}

function expectRuleError(fn, code) {
    assert.throws(fn, function (error) {
        return error instanceof Engine.RuleError && error.code === code;
    });
}

function totalChipValue(state) {
    return state.chips.player + state.chips.ai + state.pot;
}

test("新游戏初始状态正确，发牌与底注符合约定", function () {
    const state = Engine.createGame({ seed: 42 });
    const allIds = [
        ...state.hands.player,
        ...state.hands.ai,
        ...state.deck
    ].map(function (item) { return item.id; });

    assert.equal(state.phase, "SELECT");
    assert.equal(state.roundNumber, 1);
    assert.equal(state.firstSeat, "player");
    assert.equal(state.toAct, null);
    assert.equal(state.hands.player.length, 2);
    assert.equal(state.hands.ai.length, 2);
    assert.equal(state.deck.length, 48);
    assert.equal(state.chips.player, 9);
    assert.equal(state.chips.ai, 9);
    assert.equal(state.pot, 2);
    assert.deepEqual(state.contributions, { player: 1, ai: 1 });
    assert.equal(totalChipValue(state), 20);
    assert.equal(new Set(allIds).size, 52);
    assert.deepEqual(Engine.getLegalActions(state, "player"), ["SELECT_CARD"]);
});

test("玩家视图不泄露对手手牌、对手选择、牌堆和随机种子", function () {
    let state = Engine.createGame({ seed: 42 });
    const initialPlayerView = Engine.getPlayerView(state, "player");

    assert.equal("deck" in initialPlayerView, false);
    assert.equal("hands" in initialPlayerView, false);
    assert.equal("selected" in initialPlayerView, false);
    assert.equal("seed" in initialPlayerView, false);
    assert.equal(
        JSON.stringify(initialPlayerView).includes(state.hands.ai[0].id),
        false
    );

    const pickedId = state.hands.player[0].id;
    state = Engine.applyAction(state, {
        type: "SELECT_CARD",
        seat: "player",
        cardId: pickedId
    });

    const aiViewBeforeOwnPick = Engine.getPlayerView(state, "ai");

    assert.equal(aiViewBeforeOwnPick.opponentReady, true);
    assert.equal(JSON.stringify(aiViewBeforeOwnPick).includes(pickedId), false);

    const aiPickedId = state.hands.ai[0].id;
    state = Engine.applyAction(state, {
        type: "SELECT_CARD",
        seat: "ai",
        cardId: aiPickedId
    });

    const playerView = Engine.getPlayerView(state, "player");

    assert.equal(state.phase, "BETTING");
    assert.equal(playerView.opponentReady, true);
    assert.equal(JSON.stringify(playerView).includes(aiPickedId), false);
    assert.equal(playerView.opponentCounts.up + playerView.opponentCounts.down, 2);
    assert.deepEqual(playerView.legalActions, ["CHECK", "RAISE"]);
    assert.equal(playerView.bettingOptions.callCost, 0);
    assert.equal(playerView.bettingOptions.raiseCost, 1);
    assert.equal(playerView.bettingOptions.canFold, false);
});

test("选牌只能选自己的牌，双方都锁定后才进入下注", function () {
    const initial = Engine.createGame({ seed: 7 });
    const wrongCardId = initial.hands.ai[0].id;

    expectRuleError(function () {
        Engine.applyAction(initial, {
            type: "SELECT_CARD",
            seat: "player",
            cardId: wrongCardId
        });
    }, "CARD_NOT_IN_HAND");

    let state = Engine.applyAction(initial, {
        type: "SELECT_CARD",
        seat: "player",
        cardId: initial.hands.player[0].id
    });

    assert.equal(state.phase, "SELECT");
    assert.equal(state.toAct, null);
    assert.deepEqual(Engine.getLegalActions(state, "player"), []);
    assert.deepEqual(Engine.getLegalActions(state, "ai"), ["SELECT_CARD"]);

    expectRuleError(function () {
        Engine.applyAction(state, {
            type: "SELECT_CARD",
            seat: "player",
            cardId: state.hands.player[1].id
        });
    }, "ALREADY_SELECTED");

    state = Engine.applyAction(state, {
        type: "SELECT_CARD",
        seat: "ai",
        cardId: state.hands.ai[1].id
    });

    assert.equal(state.phase, "BETTING");
    assert.equal(state.toAct, "player");
});

test("过牌-过牌摊牌结算正确，下一轮弃牌补牌并交换先手", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 123 }), 0, 0);
    const playedPlayer = state.hands.player[0];
    const playedAi = state.hands.ai[0];
    const expected = Cards.compareCards(playedPlayer, playedAi);
    const keptPlayerId = state.hands.player[1].id;
    const keptAiId = state.hands.ai[1].id;
    const deckBefore = state.deck.length;

    state = Helpers.act(state, "CHECK", "player");

    assert.equal(state.phase, "BETTING");
    assert.equal(state.toAct, "ai");
    assert.equal(state.lastAction, "check");
    assert.equal(state.pot, 2);
    assert.deepEqual(Engine.getLegalActions(state, "player"), []);

    state = Helpers.act(state, "CHECK", "ai");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.pot, 0);
    assert.equal(state.toAct, null);
    assert.equal(totalChipValue(state), 20);
    assert.equal(state.lastResult.reason, "showdown");
    assert.equal(state.lastResult.comparison, expected);
    assert.equal(state.lastResult.playerCard.id, playedPlayer.id);
    assert.equal(state.lastResult.aiCard.id, playedAi.id);
    assert.equal(state.history.length, 1);
    assert.deepEqual(Engine.getLegalActions(state, "player"), ["NEXT_ROUND"]);

    if (expected === "WIN") {
        assert.equal(state.lastResult.winner, "player");
        assert.equal(state.chips.player, 11);
        assert.equal(state.chips.ai, 9);
        assert.equal(state.lastResult.potAwarded, 2);
    } else if (expected === "LOSE") {
        assert.equal(state.lastResult.winner, "ai");
        assert.equal(state.chips.player, 9);
        assert.equal(state.chips.ai, 11);
        assert.equal(state.lastResult.potAwarded, 2);
    } else {
        assert.equal(state.lastResult.winner, "tie");
        assert.equal(state.chips.player, 10);
        assert.equal(state.chips.ai, 10);
        assert.deepEqual(state.lastResult.refunded, { player: 1, ai: 1 });
    }

    const chipsBeforeNextRound = Object.assign({}, state.chips);

    state = Engine.applyAction(state, { type: "NEXT_ROUND" });

    assert.equal(state.phase, "SELECT");
    assert.equal(state.roundNumber, 2);
    assert.equal(state.firstSeat, "ai");
    assert.equal(state.chips.player, chipsBeforeNextRound.player - 1);
    assert.equal(state.chips.ai, chipsBeforeNextRound.ai - 1);
    assert.equal(state.pot, 2);
    assert.equal(state.lastResult, null);
    assert.deepEqual(state.selected, { player: null, ai: null });
    assert.equal(state.hands.player.length, 2);
    assert.equal(state.hands.ai.length, 2);
    assert.equal(state.deck.length, deckBefore - 2);
    assert.equal(state.discard.length, 2);
    assert.deepEqual(
        state.discard.map(function (item) { return item.id; }).sort(),
        [playedPlayer.id, playedAi.id].sort()
    );
    assert.equal(state.hands.player.some(function (item) {
        return item.id === keptPlayerId;
    }), true);
    assert.equal(state.hands.ai.some(function (item) {
        return item.id === keptAiId;
    }), true);
    assert.equal(state.hands.player.some(function (item) {
        return item.id === playedPlayer.id;
    }), false);
    assert.equal(state.hands.ai.some(function (item) {
        return item.id === playedAi.id;
    }), false);

    const allIds = [
        ...state.hands.player,
        ...state.hands.ai,
        ...state.deck,
        ...state.discard
    ].map(function (item) { return item.id; });
    assert.equal(allIds.length, 52);
    assert.equal(new Set(allIds).size, 52);
});

test("AI 弃牌时玩家赢得底池，仍亮牌、弃牌并补牌", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 77 }), 0, 0);
    const playerPlayed = state.hands.player[0];
    const aiPlayed = state.hands.ai[0];
    const comparison = Cards.compareCards(playerPlayed, aiPlayed);

    state = Helpers.act(state, "RAISE", "player");

    assert.equal(state.chips.player, 8);
    assert.equal(state.chips.ai, 9);
    assert.equal(state.contributions.player, 2);
    assert.equal(state.contributions.ai, 1);
    assert.equal(state.pot, 3);
    assert.equal(state.currentBet, 2);
    assert.equal(state.raisesUsed, 1);
    assert.equal(state.toAct, "ai");
    assert.deepEqual(Engine.getLegalActions(state, "ai"), ["CALL", "RAISE", "FOLD"]);

    const aiOptions = Engine.getBettingOptions(state, "ai");
    assert.equal(aiOptions.toCall, 1);
    assert.equal(aiOptions.callCost, 1);
    assert.equal(aiOptions.raiseCost, 2);
    assert.equal(aiOptions.canFold, true);

    state = Helpers.act(state, "FOLD", "ai");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.pot, 0);
    assert.equal(state.chips.player, 11);
    assert.equal(state.chips.ai, 9);
    assert.equal(state.lastResult.reason, "fold");
    assert.equal(state.lastResult.foldedBy, "ai");
    assert.equal(state.lastResult.winner, "player");
    assert.equal(state.lastResult.potAwarded, 3);
    assert.equal(state.lastResult.comparison, comparison);
    assert.equal(state.lastResult.playerCard.id, playerPlayed.id);
    assert.equal(state.lastResult.aiCard.id, aiPlayed.id);

    state = Engine.applyAction(state, { type: "NEXT_ROUND" });

    assert.equal(state.roundNumber, 2);
    assert.equal(state.firstSeat, "ai");
    assert.equal(state.chips.player, 10);
    assert.equal(state.chips.ai, 8);
    assert.equal(state.deck.length, 46);
    assert.equal(state.discard.length, 2);
    assert.equal(state.hands.player.some(function (item) {
        return item.id === playerPlayed.id;
    }), false);
    assert.equal(state.hands.ai.some(function (item) {
        return item.id === aiPlayed.id;
    }), false);
});

test("玩家面对 AI 加注时弃牌，AI 赢得底池且牌局继续补牌", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 78 }), 0, 0);
    const playedPlayer = state.hands.player[0];
    const playedAi = state.hands.ai[0];

    state = Helpers.act(state, "CHECK", "player");
    state = Helpers.act(state, "RAISE", "ai");

    assert.equal(state.chips.player, 9);
    assert.equal(state.chips.ai, 8);
    assert.equal(state.contributions.player, 1);
    assert.equal(state.contributions.ai, 2);
    assert.equal(state.pot, 3);
    assert.equal(state.toAct, "player");
    assert.deepEqual(Engine.getLegalActions(state, "player"), ["CALL", "RAISE", "FOLD"]);

    const options = Engine.getBettingOptions(state, "player");
    assert.equal(options.toCall, 1);
    assert.equal(options.raiseCost, 2);

    state = Helpers.act(state, "FOLD", "player");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.lastResult.reason, "fold");
    assert.equal(state.lastResult.foldedBy, "player");
    assert.equal(state.lastResult.winner, "ai");
    assert.equal(state.lastResult.playerCard.id, playedPlayer.id);
    assert.equal(state.lastResult.aiCard.id, playedAi.id);
    assert.equal(state.pot, 0);
    assert.equal(state.chips.player, 9);
    assert.equal(state.chips.ai, 11);
    assert.equal(totalChipValue(state), 20);

    state = Engine.applyAction(state, { type: "NEXT_ROUND" });

    assert.equal(state.roundNumber, 2);
    assert.equal(state.chips.player, 8);
    assert.equal(state.chips.ai, 10);
    assert.equal(state.discard.length, 2);
});

test("跟注后原加注方可过牌结束或再加注；达到 2 次加注上限后跟注即摊牌", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 7 }), 0, 0);
    const comparison = Cards.compareCards(
        state.hands.player[0],
        state.hands.ai[0]
    );

    state = Helpers.act(state, "RAISE", "player");
    state = Helpers.act(state, "CALL", "ai");

    assert.equal(state.phase, "BETTING");
    assert.equal(state.toAct, "player");
    assert.equal(state.raisesUsed, 1);
    assert.equal(state.lastAction, "call");
    assert.equal(state.contributions.player, 2);
    assert.equal(state.contributions.ai, 2);
    assert.equal(state.pot, 4);
    assert.equal(state.chips.player, 8);
    assert.equal(state.chips.ai, 8);
    assert.deepEqual(Engine.getLegalActions(state, "player"), ["CHECK", "RAISE"]);

    state = Helpers.act(state, "RAISE", "player");

    assert.equal(state.raisesUsed, 2);
    assert.equal(state.currentBet, 3);
    assert.equal(state.contributions.player, 3);
    assert.equal(state.contributions.ai, 2);
    assert.equal(state.chips.player, 7);
    assert.equal(state.chips.ai, 8);
    assert.equal(state.pot, 5);
    assert.equal(state.toAct, "ai");
    assert.deepEqual(Engine.getLegalActions(state, "ai"), ["CALL", "FOLD"]);
    assert.equal(Engine.getBettingOptions(state, "ai").canRaise, false);
    assert.equal(Engine.getBettingOptions(state, "ai").raiseCost, 2);

    state = Helpers.act(state, "CALL", "ai");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.pot, 0);
    assert.equal(state.contributions.player, 3);
    assert.equal(state.contributions.ai, 3);
    assert.equal(state.chips.player + state.chips.ai, 20);
    assert.equal(state.lastResult.comparison, comparison);
    assert.equal(state.lastResult.reason, "showdown");

    if (comparison === "DRAW") {
        assert.deepEqual(state.lastResult.refunded, { player: 3, ai: 3 });
        assert.equal(state.chips.player, 10);
        assert.equal(state.chips.ai, 10);
        assert.equal(state.lastResult.potAwarded, 0);
    } else {
        const winner = comparison === "WIN" ? "player" : "ai";
        const loser = winner === "player" ? "ai" : "player";
        assert.equal(state.lastResult.winner, winner);
        assert.equal(state.lastResult.potAwarded, 6);
        assert.equal(state.chips[winner], 13);
        assert.equal(state.chips[loser], 7);
    }
});

test("跟注后原加注方选择过牌，也能摊牌", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 91 }), 0, 0);

    state = Helpers.act(state, "CHECK", "player");
    state = Helpers.act(state, "RAISE", "ai");
    state = Helpers.act(state, "CALL", "player");

    assert.equal(state.phase, "BETTING");
    assert.equal(state.toAct, "ai");
    assert.equal(state.lastAction, "call");
    assert.deepEqual(Engine.getLegalActions(state, "ai"), ["CHECK", "RAISE"]);

    state = Helpers.act(state, "CHECK", "ai");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.pot, 0);
    assert.equal(state.lastResult.reason, "showdown");
    assert.equal(totalChipValue(state), 20);
});

test("同点数时按双方实际投入退款；加注后的平局也不会吞筹码", function () {
    const topCards = [
        card("2", "spades"),
        card("2", "hearts"),
        card("2", "clubs"),
        card("2", "diamonds")
    ];
    let state = Engine.createGame({
        deck: Helpers.makeRiggedDeck(topCards)
    });

    assert.deepEqual(
        state.hands.player.map(function (item) { return item.rank; }),
        ["2", "2"]
    );
    assert.deepEqual(
        state.hands.ai.map(function (item) { return item.rank; }),
        ["2", "2"]
    );

    state = Helpers.selectBoth(state, 0, 0);
    state = Helpers.act(state, "CHECK", "player");
    state = Helpers.act(state, "CHECK", "ai");

    assert.equal(state.lastResult.comparison, "DRAW");
    assert.equal(state.lastResult.winner, "tie");
    assert.equal(state.lastResult.potAwarded, 0);
    assert.deepEqual(state.lastResult.refunded, { player: 1, ai: 1 });
    assert.equal(state.chips.player, 10);
    assert.equal(state.chips.ai, 10);
    assert.equal(state.pot, 0);

    state = Engine.applyAction(state, { type: "NEXT_ROUND" });
    // 新一轮抽到的牌不再固定，直接开新局验证加注后的平局退款。
    state = Engine.createGame({
        deck: Helpers.makeRiggedDeck(topCards)
    });
    state = Helpers.selectBoth(state, 0, 0);
    state = Helpers.act(state, "RAISE", "player");
    state = Helpers.act(state, "CALL", "ai");
    state = Helpers.act(state, "RAISE", "player");
    state = Helpers.act(state, "CALL", "ai");

    assert.equal(state.phase, "ROUND_END");
    assert.equal(state.lastResult.comparison, "DRAW");
    assert.deepEqual(state.lastResult.refunded, { player: 3, ai: 3 });
    assert.equal(state.lastResult.potAwarded, 0);
    assert.equal(state.chips.player, 10);
    assert.equal(state.chips.ai, 10);
    assert.equal(state.pot, 0);
});

test("筹码归零即结束，终局后不能继续行动", function () {
    let state = null;

    for (let seed = 1; seed <= 100; seed++) {
        const candidate = Engine.createGame({
            seed: seed,
            config: { startingChips: 1 }
        });
        const outcome = Cards.compareCards(
            candidate.hands.player[0],
            candidate.hands.ai[0]
        );

        if (outcome !== "DRAW") {
            state = candidate;
            break;
        }
    }

    assert.ok(state, "应当能找到一个首轮非平局的种子");

    const outcome = Cards.compareCards(state.hands.player[0], state.hands.ai[0]);
    const expectedWinner = outcome === "WIN" ? "player" : "ai";

    assert.equal(state.chips.player, 0);
    assert.equal(state.chips.ai, 0);
    assert.equal(state.pot, 2);

    state = Helpers.selectBoth(state, 0, 0);
    assert.deepEqual(Engine.getLegalActions(state, "player"), ["CHECK"]);
    assert.equal(Engine.getBettingOptions(state, "player").canRaise, false);

    expectRuleError(function () {
        Helpers.act(state, "RAISE", "player");
    }, "ILLEGAL_ACTION");

    state = Helpers.act(state, "CHECK", "player");
    state = Helpers.act(state, "CHECK", "ai");

    assert.equal(state.phase, "FINISHED");
    assert.equal(state.finishReason, "bankrupt");
    assert.equal(state.finalWinner, expectedWinner);
    assert.equal(state.chips[expectedWinner], 2);
    assert.equal(state.chips[expectedWinner === "player" ? "ai" : "player"], 0);
    assert.equal(state.pot, 0);
    assert.deepEqual(Engine.getLegalActions(state, "player"), []);
    expectRuleError(function () {
        Engine.applyAction(state, { type: "NEXT_ROUND" });
    }, "WRONG_PHASE");
});

test("牌堆不足 2 张时在结算后结束，并记录牌堆耗尽原因", function () {
    let state = Helpers.selectBoth(Engine.createGame({ seed: 11 }), 0, 0);
    state = Object.assign({}, state, { deck: [] });

    state = Helpers.act(state, "CHECK", "player");
    state = Helpers.act(state, "CHECK", "ai");

    assert.equal(state.phase, "FINISHED");
    assert.equal(state.finishReason, "deckExhausted");
    assert.equal(state.finalWinner, state.chips.player > state.chips.ai
        ? "player"
        : state.chips.ai > state.chips.player ? "ai" : "tie");
    assert.equal(state.pot, 0);
    expectRuleError(function () {
        Engine.applyAction(state, { type: "NEXT_ROUND" });
    }, "WRONG_PHASE");
});

test("非法动作会被规则错误拦截，而不是产生半个状态", function () {
    const initial = Engine.createGame({ seed: 55 });

    expectRuleError(function () {
        Helpers.act(initial, "CHECK", "player");
    }, "WRONG_PHASE");

    const betting = Helpers.selectBoth(initial, 0, 0);

    expectRuleError(function () {
        Helpers.act(betting, "CHECK", "ai");
    }, "NOT_YOUR_TURN");

    expectRuleError(function () {
        Helpers.act(betting, "CALL", "player");
    }, "ILLEGAL_ACTION");

    expectRuleError(function () {
        Helpers.act(betting, "FOLD", "player");
    }, "ILLEGAL_ACTION");

    expectRuleError(function () {
        Engine.applyAction(betting, { type: "NEXT_ROUND" });
    }, "WRONG_PHASE");

    expectRuleError(function () {
        Engine.applyAction(betting, null);
    }, "BAD_ACTION");
});

test("随机合法动作跑 300 局：筹码守恒、牌不丢失、状态机不卡死", function () {
    const GAMES = 300;

    for (let seed = 1; seed <= GAMES; seed++) {
        let state = Engine.createGame({ seed: seed });
        const rng = Rng.createRng((seed ^ 0xA11CE) >>> 0);
        let steps = 0;

        while (state.phase !== "FINISHED") {
            assert.ok(++steps < 10000, "对局未能结束，seed=" + seed);
            assert.equal(Number.isInteger(state.chips.player), true);
            assert.equal(Number.isInteger(state.chips.ai), true);
            assert.ok(state.chips.player >= 0);
            assert.ok(state.chips.ai >= 0);
            assert.equal(totalChipValue(state), 20);

            const ids = [
                ...state.hands.player,
                ...state.hands.ai,
                ...state.deck,
                ...state.discard
            ].map(function (item) { return item.id; });

            assert.equal(ids.length, 52);
            assert.equal(new Set(ids).size, 52);

            if (state.phase === "SELECT") {
                for (const seat of ["player", "ai"]) {
                    if (state.selected[seat] === null) {
                        const hand = state.hands[seat];
                        const chosen = hand[Math.floor(rng() * hand.length)];
                        state = Engine.applyAction(state, {
                            type: "SELECT_CARD",
                            seat: seat,
                            cardId: chosen.id
                        });
                    }
                }
            } else if (state.phase === "BETTING") {
                const seat = state.toAct;
                const legal = Engine.getLegalActions(state, seat);
                const action = legal[Math.floor(rng() * legal.length)];
                state = Engine.applyAction(state, {
                    type: action,
                    seat: seat
                });
            } else if (state.phase === "ROUND_END") {
                assert.ok(state.lastResult);
                assert.equal(state.pot, 0);
                state = Engine.applyAction(state, { type: "NEXT_ROUND" });
            } else {
                assert.fail("未知阶段：" + state.phase);
            }
        }

        assert.equal(state.pot, 0);
        assert.equal(state.chips.player + state.chips.ai, 20);
        assert.ok(
            state.finishReason === "bankrupt" ||
            state.finishReason === "deckExhausted"
        );
        assert.equal(state.finalWinner, state.chips.player > state.chips.ai
            ? "player"
            : state.chips.ai > state.chips.player ? "ai" : "tie");
    }
});
