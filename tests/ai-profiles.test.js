"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Cards = require("../js/card.js");
const Engine = require("../js/engine.js");
const Rng = require("../js/rng.js");
const AI = require("../js/ai.js");
const Opponents = require("../js/opponents.js");
const Helpers = require("./helpers.js");

const ROSTER_MODELS = Opponents.ROSTER.map(function (opponent) { return opponent.model; });

function syntheticDecisionView(actionLog) {
    const played = Cards.createCard("10", "spades");
    const kicker = Cards.createCard("4", "clubs");

    return {
        seat: "player",
        roundNumber: 1,
        myHand: [played, kicker],
        mySelectedCard: played,
        mySelectedCardId: played.id,
        opponentHandCount: 2,
        opponentCounts: { up: 2, down: 0 },
        discardPile: [],
        history: [],
        actionLog: actionLog || [],
        legalActions: ["CHECK", "RAISE"],
        bettingOptions: { toCall: 0, callCost: 0, canRaise: true, raiseCost: 1, targetBet: 2 },
        pot: 2,
        chips: { player: 9, ai: 9 },
        contributions: { player: 1, ai: 1 }
    };
}

test("模型目录包含名册的五种模型，读取配置返回独立副本且拒绝未知模型", function () {
    assert.deepEqual(Object.keys(AI.PROFILES), ["rookie", "accountant", "trickster", "king", "fallen"]);
    assert.deepEqual(ROSTER_MODELS, ["rookie", "accountant", "trickster", "king", "fallen"]);

    for (const modelId of ROSTER_MODELS) {
        const profile = AI.getProfile(modelId);

        assert.equal(profile.id, modelId);
        assert.ok(profile.label.length > 0);
        assert.ok(["naive", "legacy", "adaptive"].includes(profile.strategy));
        assert.ok(["random", "greedy", "smart"].includes(profile.cardMode));

        profile.openingRaiseThreshold = -100;
        profile.strategy = "tampered";
        assert.notEqual(AI.PROFILES[modelId].openingRaiseThreshold, -100, "不能修改冻结的模型目录");
        assert.notEqual(AI.PROFILES[modelId].strategy, "tampered");
    }

    assert.equal(AI.PROFILES.king.openingRaiseThreshold, 0.58);
    assert.equal(AI.PROFILES.king.foldExploit, 0.55);
    assert.equal(AI.PROFILES.fallen.strategy, "legacy");
    assert.equal(AI.PROFILES.fallen.openingRaiseThreshold, 0.70);
    assert.throws(function () { AI.getProfile("not-a-model"); }, /未知的 AI 模型/);
    assert.throws(function () { AI.chooseCard(syntheticDecisionView(), "not-a-model"); }, /未知的 AI 模型/);
});

test("三种策略的选牌：随机派按随机数挑、精算读胜率、读心兼顾留牌价值", function () {
    const base = syntheticDecisionView();
    const firstId = base.myHand[0].id;
    const secondId = base.myHand[1].id;

    assert.equal(AI.chooseCard(base, "rookie", function () { return 0; }), firstId);
    assert.equal(AI.chooseCard(base, "rookie", function () { return 0.999999; }), secondId);
    assert.equal(AI.chooseCard(base, "accountant"), firstId);
    assert.equal(AI.chooseCard(base, "trickster"), firstId);
    assert.equal(AI.chooseCard(base, "king"), firstId);
    assert.equal(AI.chooseCard(base, function () { return 0.999999; }), firstId, "旧签名 chooseCard(view, rng) 仍按默认精算模式工作");
    // 没有手牌的视图不能继续选牌。
    assert.throws(function () {
        AI.chooseCard(Object.assign({}, base, { myHand: [] }), "king");
    }, /AI 没有手牌/);
    assert.throws(function () { AI.estimateEquity(firstId, null); }, /无效的玩家视图/);
});

test("读心模型把对手本轮加注视为更强的范围，面对加注时胜率应低于面对过牌", function () {
    const card = syntheticDecisionView().myHand[0];
    const passiveView = syntheticDecisionView([
        { round: 1, seat: "ai", type: "CHECK" }
    ]);
    const aggressiveView = syntheticDecisionView([
        { round: 1, seat: "ai", type: "RAISE", amount: 1, to: 2 }
    ]);
    const baseline = AI.estimateEquity(card, syntheticDecisionView());
    const passive = AI.estimateRangeEquity(card, passiveView);
    const aggressive = AI.estimateRangeEquity(card, aggressiveView);

    // 我方是 10♠，对手两张都是 UP。对手过牌时范围偏向中小牌，加注时偏向大牌。
    for (const value of [baseline, passive, aggressive]) {
        assert.ok(value > 0 && value < 1);
    }
    assert.ok(passive > aggressive, "过牌范围应比加注范围明显更弱");
    assert.ok(passive > baseline, "对手过牌应使我方胜率高于均匀先验");
    assert.ok(aggressive < baseline, "对手加注应使我方胜率低于均匀先验");

    const unknown = syntheticDecisionView();
    assert.ok(Math.abs(AI.estimateRangeEquity(card, unknown) - baseline) < 1e-12, "没有行动时范围胜率应等于均匀胜率");
});

test("读心模型只从已摊牌历史估计对手诈唬率和弃牌率，样本少时向先验收敛", function () {
    const noHistory = syntheticDecisionView();
    const prior = AI.collectOpponentStats(noHistory);

    assert.deepEqual(
        { raiseRounds: prior.raiseRounds, weakRaiseRounds: prior.weakRaiseRounds, facedRounds: prior.facedRounds, folds: prior.folds },
        { raiseRounds: 0, weakRaiseRounds: 0, facedRounds: 0, folds: 0 }
    );
    assert.ok(Math.abs(prior.bluffRate - 0.125) < 1e-12);
    assert.ok(Math.abs(prior.foldRate - 1 / 3) < 1e-12);

    const weakThree = Cards.createCard("3", "spades");
    const observedView = syntheticDecisionView([
        { round: 1, seat: "ai", type: "RAISE", amount: 1, to: 2 },
        { round: 1, seat: "ai", type: "CALL", amount: 1 }
    ]);
    observedView.history = [
        { round: 1, aiCard: weakThree }
    ];
    const observed = AI.collectOpponentStats(observedView);

    assert.equal(observed.raiseRounds, 1);
    assert.equal(observed.weakRaiseRounds, 1, "亮出的 3 是弱牌，应被计成一次弱牌加注");
    assert.equal(observed.facedRounds, 1);
    assert.equal(observed.folds, 0);
    assert.ok(observed.bluffRate > prior.bluffRate);
    assert.ok(Math.abs(observed.bluffRate - 2 / 9) < 1e-12);
    assert.equal(AI.estimateRawStrength(weakThree) < 0.42, true);

    const aiSeatView = syntheticDecisionView([
        { round: 1, seat: "player", type: "FOLD" }
    ]);
    aiSeatView.seat = "ai";
    aiSeatView.history = [{ round: 1, playerCard: Cards.createCard("A", "hearts") }];
    const aiSeatStats = AI.collectOpponentStats(aiSeatView);

    assert.equal(aiSeatStats.raiseRounds, 0);
    assert.equal(aiSeatStats.facedRounds, 1);
    assert.equal(aiSeatStats.folds, 1, "AI 视角应统计玩家座位的行动");
    assert.ok(aiSeatStats.foldRate > prior.foldRate);
});

test("五位对手都能从各自视角在真实对局中合法行动并打完双方座位", function () {
    for (const modelId of ROSTER_MODELS) {
        for (const aiSeatModel of [modelId, "accountant"]) {
            for (const seed of [1, 19]) {
                const random = Rng.createRng(seed * 131 + 7);
                let state = Engine.createGame({ seed: seed });
                let steps = 0;
                const hmac = [];

                while (state.phase !== "FINISHED") {
                    steps += 1;
                    assert.ok(steps < 5000, "对局不应陷入死循环");

                    if (state.phase === "SELECT") {
                        for (const seat of ["player", "ai"]) {
                            const view = Engine.getPlayerView(state, seat);
                            if (view.mySelectedCardId !== null) {
                                continue;
                            }
                            const profileId = seat === "player" ? modelId : aiSeatModel;
                            const cardId = AI.chooseCard(view, profileId, random);
                            assert.ok(view.myHand.some(function (card) { return card.id === cardId; }), "AI 必须从自己的手牌中选牌");
                            hmac.push(cardId);
                            state = Engine.applyAction(state, { type: "SELECT_CARD", seat: seat, cardId: cardId });
                        }
                        continue;
                    }

                    if (state.phase === "BETTING") {
                        const seat = state.toAct;
                        const view = Engine.getPlayerView(state, seat);
                        const profileId = seat === "player" ? modelId : aiSeatModel;
                        const type = AI.chooseBet(view, random, profileId);
                        assert.ok(view.legalActions.includes(type), modelId + " 在 " + seat + " 座位选择了非法动作 " + type);
                        state = Engine.applyAction(state, { type: type, seat: seat });
                        continue;
                    }

                    if (state.phase === "ROUND_END") {
                        state = Engine.applyAction(state, { type: "NEXT_ROUND", seat: "player" });
                        continue;
                    }

                    assert.fail("未知游戏阶段：" + state.phase);
                }

                assert.equal(state.pot, 0);
                assert.equal(state.chips.player + state.chips.ai, state.config.startingChips * 2);
                assert.ok(["player", "ai", "tie"].includes(state.finalWinner));
                assert.ok(["bankrupt", "deckExhausted"].includes(state.finishReason));
                assert.ok(state.roundNumber >= 1);
                assert.ok(hmac.length >= 4);
            }
        }
    }
});

test("读心模型可以在真实对局读取已公开行动而不读取隐藏状态", function () {
    const state = Helpers.selectBoth(Engine.createGame({
        seed: 42,
        deck: Helpers.makeRiggedDeck([
            Cards.createCard("A", "spades"),
            Cards.createCard("K", "clubs"),
            Cards.createCard("2", "hearts"),
            Cards.createCard("Q", "diamonds")
        ])
    }), 0, 0);
    const aiView = Engine.getPlayerView(state, "ai");
    const parent = Engine.getPlayerView(state, "player");

    assert.equal(aiView.seat, "ai");
    assert.deepEqual(aiView.myHand.map(function (card) { return card.id; }).sort(), ["clubs-K", "diamonds-Q"]);
    assert.equal(aiView.opponentHandCount, 2);
    assert.equal(JSON.stringify(aiView).includes("spades-A"), false, "AI 的玩家视图不应该包含对手手牌 A♠");
    assert.equal("hands" in aiView, false);
    assert.equal("deck" in aiView, false);
    assert.equal(parent.myHand.some(function (card) { return card.id === "clubs-K"; }), false);

    const kingCard = AI.chooseCard(aiView, "king");

    assert.ok(["clubs-K", "diamonds-Q"].includes(kingCard));
    assert.deepEqual(AI.getUnseenCards(aiView).map(function (card) { return card.id; }).includes("spades-A"), true);

    // 玩家加注后，AI 视图能看到这个动作并据此调整范围胜率。
    const beforeRaiseEquity = AI.estimateRangeEquity(aiView.mySelectedCard, aiView);
    const raised = Engine.applyAction(state, { type: "RAISE", seat: "player" });
    const afterRaise = Engine.getPlayerView(raised, "ai");
    const afterRaiseEquity = AI.estimateRangeEquity(afterRaise.mySelectedCard, afterRaise);

    assert.equal(afterRaise.lastAction, "raise");
    assert.equal(afterRaise.toAct, "ai");
    assert.equal(afterRaise.actionLog.some(function (entry) {
        return entry.seat === "player" && entry.type === "RAISE";
    }), true);
    assert.ok(afterRaiseEquity < beforeRaiseEquity, "面对玩家加注，读心模型应下调当前胜率估计");
    assert.equal(AI.collectOpponentStats(afterRaise).raiseRounds, 0, "当前未摊牌的行动不能算作历史样本");
    assert.equal(AI.collectOpponentStats(afterRaise).facedRounds, 0);
    const response = AI.chooseBet(afterRaise, Rng.createRng(5), "king");
    assert.ok(afterRaise.legalActions.includes(response));
});
