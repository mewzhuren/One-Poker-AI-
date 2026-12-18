"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Cards = require("../js/card.js");
const Engine = require("../js/engine.js");
const AI = require("../js/ai.js");
const Rng = require("../js/rng.js");
const Helpers = require("./helpers.js");

function makeBetView(overrides) {
    const selected = overrides.mySelectedCard;
    const toCall = overrides.toCall || 0;
    const canRaise = overrides.canRaise !== false;
    const legalActions = overrides.legalActions ||
        (toCall === 0
            ? (canRaise ? ["CHECK", "RAISE"] : ["CHECK"])
            : (canRaise ? ["CALL", "RAISE", "FOLD"] : ["CALL", "FOLD"]));

    return Object.assign({
        myHand: [selected, Cards.createCard("2", "hearts")],
        mySelectedCard: selected,
        opponentCounts: { up: 2, down: 0 },
        discardPile: [],
        pot: 3,
        legalActions: legalActions,
        bettingOptions: {
            toCall: toCall,
            callCost: toCall,
            raiseCost: toCall + 1,
            canCheck: toCall === 0,
            canCall: toCall > 0,
            canRaise: canRaise,
            canFold: toCall > 0
        }
    }, overrides);
}

function playGame(seed, playerPolicy, aiPolicy) {
    let state = Engine.createGame({ seed: seed });
    let guard = 0;

    while (state.phase !== "FINISHED") {
        assert.ok(++guard < 20000, "对局未结束，seed=" + seed);

        if (state.phase === "SELECT") {
            for (const seat of ["player", "ai"]) {
                if (state.selected[seat] !== null) {
                    continue;
                }

                const view = Engine.getPlayerView(state, seat);
                const policy = seat === "player" ? playerPolicy : aiPolicy;
                const cardId = policy.chooseCard(view);

                assert.ok(view.myHand.some(function (card) {
                    return card.id === cardId;
                }), "AI 选了不在自己手里的牌");

                state = Engine.applyAction(state, {
                    type: "SELECT_CARD",
                    seat: seat,
                    cardId: cardId
                });
            }
        } else if (state.phase === "BETTING") {
            const seat = state.toAct;
            const view = Engine.getPlayerView(state, seat);
            const policy = seat === "player" ? playerPolicy : aiPolicy;
            const action = policy.chooseBet(view);

            assert.ok(
                view.legalActions.includes(action),
                "返回了非法动作 " + action + "，合法动作：" +
                    view.legalActions.join(",") + "，seed=" + seed
            );

            state = Engine.applyAction(state, {
                type: action,
                seat: seat
            });
        } else if (state.phase === "ROUND_END") {
            state = Engine.applyAction(state, { type: "NEXT_ROUND" });
        } else {
            assert.fail("未知阶段：" + state.phase);
        }
    }

    return state;
}

function makeAiPolicy(seed) {
    const rng = Rng.createRng(seed);

    return {
        chooseCard: function (view) {
            return AI.chooseCard(view);
        },
        chooseBet: function (view) {
            return AI.chooseBet(view, rng);
        }
    };
}

function makeRandomPolicy(seed) {
    const rng = Rng.createRng(seed);

    return {
        chooseCard: function (view) {
            const index = Math.floor(rng() * view.myHand.length);
            return view.myHand[index].id;
        },
        chooseBet: function (view) {
            const legal = view.legalActions;
            const index = Math.floor(rng() * legal.length);
            return legal[index];
        }
    };
}

function makeAlwaysRaisePolicy() {
    return {
        chooseCard: function (view) {
            return view.myHand[0].id;
        },
        chooseBet: function (view) {
            if (view.legalActions.includes("RAISE")) {
                return "RAISE";
            }

            if (view.legalActions.includes("CHECK")) {
                return "CHECK";
            }

            if (view.legalActions.includes("CALL")) {
                return "CALL";
            }

            return "FOLD";
        }
    };
}

test("AI 因为知道双方 UP/DOWN 信息，会在 A/2 与 7/2 中做出不同选择", function () {
    const upDeck = Helpers.makeRiggedDeck([
        Cards.createCard("A", "spades"),
        Cards.createCard("K", "clubs"),
        Cards.createCard("2", "hearts"),
        Cards.createCard("Q", "diamonds")
    ]);
    const upState = Engine.createGame({ deck: upDeck });
    const upView = Engine.getPlayerView(upState, "player");

    assert.deepEqual(upView.opponentCounts, { up: 2, down: 0 });
    assert.equal(AI.chooseCard(upView), "spades-A");
    assert.ok(AI.estimateEquity(upView.myHand[0], upView) > 0.93);
    assert.ok(
        AI.estimateEquity(upView.myHand[0], upView) >
        AI.estimateEquity(upView.myHand[1], upView)
    );

    const downDeck = Helpers.makeRiggedDeck([
        Cards.createCard("7", "spades"),
        Cards.createCard("6", "clubs"),
        Cards.createCard("2", "hearts"),
        Cards.createCard("3", "diamonds")
    ]);
    const downState = Engine.createGame({ deck: downDeck });
    const downView = Engine.getPlayerView(downState, "player");

    assert.deepEqual(downView.opponentCounts, { up: 0, down: 2 });
    assert.equal(AI.chooseCard(downView), "spades-7");
    assert.ok(AI.estimateEquity(downView.myHand[0], downView) > 0.9);
});

test("AI 的读牌范围不包含自己的手牌或已经公开的弃牌", function () {
    const topCards = [
        Cards.createCard("A", "spades"),
        Cards.createCard("K", "clubs"),
        Cards.createCard("2", "hearts"),
        Cards.createCard("Q", "diamonds")
    ];
    const state = Engine.createGame({ deck: Helpers.makeRiggedDeck(topCards) });
    const view = Engine.getPlayerView(state, "player");
    const unseenIds = new Set(AI.getUnseenCards(view).map(function (card) {
        return card.id;
    }));

    assert.equal(unseenIds.has("spades-A"), false);
    assert.equal(unseenIds.has("hearts-2"), false);
    assert.equal(unseenIds.size, 50);
});

test("下注决策：强牌价值加注、弱牌按赔率弃牌、没有 RAISE 时绝不返回加注", function () {
    const ace = Cards.createCard("A", "spades");
    const queen = Cards.createCard("Q", "spades");
    const eight = Cards.createCard("8", "spades");

    // 无人下注，A 对对手两张 UP：价值加注。
    const strongOpen = makeBetView({ mySelectedCard: ace });
    assert.equal(AI.chooseBet(strongOpen, function () { return 0.5; }), "RAISE");

    // 同样的牌位，随机数落在价值加注概率之外：过牌。
    assert.equal(AI.chooseBet(strongOpen, function () { return 0.95; }), "CHECK");

    // 极弱的 8：默认过牌，但 rng=0 会触发低频诈唬。
    const weakOpen = makeBetView({ mySelectedCard: eight });
    assert.equal(AI.chooseBet(weakOpen, function () { return 0.5; }), "CHECK");
    assert.equal(AI.chooseBet(weakOpen, function () { return 0; }), "RAISE");

    // 面对加注，A 是价值再加注；随机数不触发价值加注时，仍按赔率跟注。
    const strongFacing = makeBetView({
        mySelectedCard: ace,
        toCall: 1
    });
    assert.equal(AI.chooseBet(strongFacing, function () { return 0.5; }), "RAISE");
    assert.equal(AI.chooseBet(strongFacing, function () { return 0.99; }), "CALL");

    // Q 的胜率约 65%，高于 1/(3+1)=25% 的底池赔率，但不满足再加注阈值。
    const queenFacing = makeBetView({
        mySelectedCard: queen,
        toCall: 1
    });
    assert.equal(AI.chooseBet(queenFacing, function () { return 0.99; }), "CALL");

    // 8 的胜率约 5.6%，低于底池赔率，弃牌。
    const weakFacing = makeBetView({
        mySelectedCard: eight,
        toCall: 1
    });
    assert.equal(AI.chooseBet(weakFacing, function () { return 0.5; }), "FOLD");
    // rng=0 会落入很低概率的面对下注诈唬区间。
    assert.equal(AI.chooseBet(weakFacing, function () { return 0; }), "RAISE");

    // 即使牌很强，只要合法动作里没有 RAISE（达到加注上限），也只能跟注。
    const capReached = makeBetView({
        mySelectedCard: ace,
        toCall: 1,
        canRaise: false
    });
    assert.deepEqual(capReached.legalActions, ["CALL", "FOLD"]);
    assert.equal(AI.chooseBet(capReached, function () { return 0.5; }), "CALL");

    // 不能加注时，弱牌也不能“诈唬”，只能按赔率弃牌。
    const weakNoRaise = makeBetView({
        mySelectedCard: eight,
        toCall: 1,
        canRaise: false
    });
    assert.equal(AI.chooseBet(weakNoRaise, function () { return 0; }), "FOLD");
});

test("AI 自对弈 60 局：每次选牌和下注都落在合法动作内", function () {
    for (let seed = 1; seed <= 60; seed++) {
        const state = playGame(
            seed,
            makeAiPolicy(seed * 17 + 1),
            makeAiPolicy(seed * 31 + 9)
        );

        assert.equal(state.pot, 0);
        assert.equal(state.chips.player + state.chips.ai, 20);
        assert.ok(
            state.finishReason === "bankrupt" ||
            state.finishReason === "deckExhausted"
        );
    }
});

test("策略 AI 对随机合法动作基线的整局胜率明显高于五五开", function () {
    const GAMES = 100;
    let aiWins = 0;
    let playerWins = 0;

    for (let seed = 1; seed <= GAMES; seed++) {
        const state = playGame(
            seed * 1009,
            makeRandomPolicy(seed),
            makeAiPolicy(seed * 7919)
        );

        if (state.finalWinner === "ai") {
            aiWins++;
        } else if (state.finalWinner === "player") {
            playerWins++;
        }
    }

    assert.ok(
        aiWins > playerWins * 2,
        "AI 只赢了 " + aiWins + " 局，随机基线赢了 " + playerWins + " 局"
    );
});

test("旧的固定加注套路不再能打穿 AI", function () {
    const GAMES = 80;
    let aiWins = 0;
    let playerWins = 0;

    for (let seed = 1; seed <= GAMES; seed++) {
        const state = playGame(
            seed * 2027,
            makeAlwaysRaisePolicy(),
            makeAiPolicy(seed * 3571)
        );

        if (state.finalWinner === "ai") {
            aiWins++;
        } else if (state.finalWinner === "player") {
            playerWins++;
        }
    }

    assert.ok(
        aiWins > playerWins,
        "AI 只赢了 " + aiWins + " 局，固定加注策略赢了 " + playerWins + " 局"
    );
});
