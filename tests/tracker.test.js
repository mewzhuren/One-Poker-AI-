"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Cards = require("../js/card.js");
const Engine = require("../js/engine.js");
const Tracker = require("../js/tracker.js");
const Helpers = require("./helpers.js");

const TOP = [
    Cards.createCard("A", "spades"),
    Cards.createCard("K", "clubs"),
    Cards.createCard("2", "hearts"),
    Cards.createCard("Q", "diamonds")
];

function sumRankCounts(analysis) {
    return analysis.unseenByRank.reduce(function (sum, item) {
        return sum + item.count;
    }, 0);
}

test("记牌器只统计自己的手牌和已公开的牌，不读取牌堆及对手暗牌", function () {
    const initial = Engine.createGame({ deck: Helpers.makeRiggedDeck(TOP), seed: 7 });
    const initialView = Engine.getPlayerView(initial, "player");
    const opening = Tracker.analyze(initialView);

    assert.equal(opening.totalCards, 52);
    assert.equal(opening.publicDiscardCount, 0);
    assert.equal(opening.deckRemaining, 48);
    assert.equal(opening.seenCount, 2);
    assert.equal(opening.unseenCount, 50);
    assert.equal(sumRankCounts(opening), 50);
    assert.equal(opening.unseenByRank.length, 13);
    assert.equal(opening.unseenByType.up + opening.unseenByType.down, 50);
    // 玩家的手牌是 A♠、2♥，未见牌里 A 和 2 各剩三张，其余点数各四张。
    assert.equal(opening.unseenByRank.find(function (item) { return item.rank === "A"; }).count, 3);
    assert.equal(opening.unseenByRank.find(function (item) { return item.rank === "2"; }).count, 3);
    assert.equal(opening.unseenByRank.find(function (item) { return item.rank === "7"; }).count, 4);

    const ready = Helpers.selectBoth(initial, 0, 0);
    const lockedView = Engine.getPlayerView(ready, "player");
    const whileLocked = Tracker.analyze(lockedView);

    assert.equal(ready.phase, "BETTING");
    assert.equal(whileLocked.revealedCards.length, 0, "选牌但未亮牌时不能把对手暗牌计入已见");
    assert.equal(whileLocked.unseenCount, 50);
    assert.equal(whileLocked.deckRemaining, 48);
    assert.equal(JSON.stringify(whileLocked).includes("diamonds-Q"), false, "AI 保留的暗牌不能出现在记牌结果中");

    const shown = Helpers.act(Helpers.act(ready, "CHECK", "player"), "CHECK", "ai");
    const shownView = Engine.getPlayerView(shown, "player");
    const afterShowdown = Tracker.analyze(shownView);
    const hiddenAiCard = shown.hands.ai.find(function (card) {
        return card.id !== shown.lastResult.aiCard.id;
    });
    const serialized = JSON.stringify(afterShowdown);

    assert.equal(shown.phase, "ROUND_END");
    assert.deepEqual(afterShowdown.revealedCards.map(function (card) { return card.id; }), ["spades-A", "clubs-K"]);
    assert.equal(afterShowdown.publicDiscardCount, 2);
    assert.equal(afterShowdown.deckRemaining, 48, "本轮打出的牌还在手里，尚未补牌");
    assert.equal(afterShowdown.seenCount, 3);
    assert.equal(afterShowdown.unseenCount, 49);
    assert.equal(sumRankCounts(afterShowdown), 49);
    assert.equal(afterShowdown.unseenByRank.find(function (item) { return item.rank === "A"; }).count, 3);
    assert.equal(afterShowdown.unseenByRank.find(function (item) { return item.rank === "K"; }).count, 3);
    assert.equal(afterShowdown.unseenByRank.find(function (item) { return item.rank === "Q"; }).count, 4);
    assert.equal(afterShowdown.unseenByRank.find(function (item) { return item.rank === "2"; }).count, 3);
    assert.equal(afterShowdown.unseenByType.up + afterShowdown.unseenByType.down, 49);
    assert.equal(serialized.includes(hiddenAiCard.id), false, "记牌结果不能泄露 AI 没打出的暗牌");
    assert.equal(serialized.includes(shown.deck[0].id), false, "记牌结果不能泄露牌堆下一张");
    assert.equal(serialized.includes(shown.deck[1].id), false, "记牌结果不能泄露牌堆下一张");

    const nextRound = Helpers.act(shown, "NEXT_ROUND", "player");
    const nextView = Engine.getPlayerView(nextRound, "player");
    const nextAnalysis = Tracker.analyze(nextView);

    assert.equal(nextRound.phase, "SELECT");
    assert.equal(nextRound.roundNumber, 2);
    assert.equal(nextRound.deck.length, 46);
    assert.equal(nextAnalysis.deckRemaining, 46);
    assert.equal(nextAnalysis.seenCount, 4, "补牌后只看自己的新牌和公开的两张牌");
    assert.equal(nextAnalysis.unseenCount, 48);
    assert.equal(nextAnalysis.publicDiscardCount, 2);
    assert.equal(sumRankCounts(nextAnalysis), 48);
    assert.equal(JSON.stringify(nextAnalysis).includes("diamonds-Q"), false, "AI 的两张当前手牌都不可见");
});

test("历史与弃牌堆重复的公开牌只计算一次，额外公开牌也算已见", function () {
    const publicView = {
        myHand: [Cards.createCard("2", "hearts")],
        opponentHandCount: 1,
        history: [{
            playerCard: Cards.createCard("A", "spades"),
            aiCard: Cards.createCard("K", "clubs")
        }],
        discardPile: [
            Cards.createCard("A", "spades"),
            Cards.createCard("K", "clubs"),
            Cards.createCard("7", "diamonds")
        ]
    };
    const analysis = Tracker.analyze(publicView);

    assert.deepEqual(analysis.revealedCards.map(function (card) { return card.id; }), [
        "spades-A", "clubs-K", "diamonds-7"
    ]);
    assert.equal(analysis.publicDiscardCount, 3);
    assert.equal(analysis.seenCount, 4);
    assert.equal(analysis.unseenCount, 48);
    assert.equal(sumRankCounts(analysis), 48);
    assert.equal(analysis.deckRemaining, 47);
    assert.equal(analysis.unseenByRank.find(function (item) { return item.rank === "A"; }).count, 3);
    assert.equal(analysis.unseenByRank.find(function (item) { return item.rank === "K"; }).count, 3);
    assert.equal(analysis.unseenByRank.find(function (item) { return item.rank === "7"; }).count, 3);
    assert.equal(analysis.unseenByRank.find(function (item) { return item.rank === "2"; }).count, 3);
    assert.equal(analysis.unseenByRank.find(function (item) { return item.rank === "3"; }).count, 4);

    assert.throws(function () { Tracker.analyze(null); }, /无效的玩家视图/);
    assert.throws(function () { Tracker.analyze({ history: [] }); }, /无效的玩家视图/);
});

test("行动文字不泄露已锁定的牌面，并完整描述下注动作", function () {
    const ready = Helpers.selectBoth(Engine.createGame({ deck: Helpers.makeRiggedDeck(TOP), seed: 8 }), 0, 0);
    const view = Engine.getPlayerView(ready, "player");
    const selectEntries = view.actionLog.filter(function (entry) { return entry.type === "SELECT_CARD"; });

    assert.equal(selectEntries.length, 2);
    assert.equal(Tracker.formatAction(selectEntries[0], { player: "你", ai: "阿柴" }), "你 已锁定暗牌");
    assert.equal(Tracker.formatAction(selectEntries[1], { player: "你", ai: "阿柴" }), "阿柴 已锁定暗牌");

    for (const entry of selectEntries) {
        const text = Tracker.formatAction(entry, { player: "你", ai: "阿柴" });
        for (const card of TOP.slice(0, 2)) {
            assert.equal(text.includes(card.id), false);
            assert.equal(text.includes(Cards.getSuitSymbol(card)), false);
        }
    }

    assert.equal(Tracker.formatAction({ seat: "player", type: "CHECK" }, { ai: "白狐" }), "你 过牌");
    assert.equal(Tracker.formatAction({ seat: "ai", type: "CHECK" }, { ai: "白狐" }), "白狐 过牌");
    assert.equal(Tracker.formatAction({ seat: "player", type: "CALL", amount: 3 }, { player: "你" }), "你 跟注 3 枚");
    assert.equal(
        Tracker.formatAction({ seat: "ai", type: "RAISE", amount: 2, to: 3 }, { ai: "白狐" }),
        "白狐 加注到 3 枚（本次投入 2 枚）"
    );
    assert.equal(Tracker.formatAction({ seat: "ai", type: "FOLD" }, { ai: "灰原" }), "灰原 弃牌");
    assert.equal(Tracker.formatAction({ seat: "player", type: "UNKNOWN" }, {}), "你：UNKNOWN");
});
