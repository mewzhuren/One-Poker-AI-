"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Cards = require("../js/card.js");
const Rng = require("../js/rng.js");

test("牌面类型边界正确：7 是 DOWN，8 是 UP", function () {
    assert.equal(Cards.createCard("2", "spades").type, "DOWN");
    assert.equal(Cards.createCard("7", "hearts").type, "DOWN");
    assert.equal(Cards.createCard("8", "clubs").type, "UP");
    assert.equal(Cards.createCard("A", "diamonds").type, "UP");
});

test("比较规则：2 吃 A，同点数平局，花色不参与比较", function () {
    const two = Cards.createCard("2", "clubs");
    const ace = Cards.createCard("A", "spades");
    const king = Cards.createCard("K", "hearts");

    assert.equal(Cards.compareCards(two, ace), "WIN");
    assert.equal(Cards.compareCards(ace, two), "LOSE");
    assert.equal(Cards.compareCards(ace, king), "WIN");
    assert.equal(Cards.compareCards(king, ace), "LOSE");
    assert.equal(
        Cards.compareCards(
            Cards.createCard("Q", "spades"),
            Cards.createCard("Q", "diamonds")
        ),
        "DRAW"
    );
});

test("单副牌是 52 张唯一牌，UP 28 张、DOWN 24 张", function () {
    const deck = Cards.createDeck();
    const ids = new Set(deck.map(function (card) {
        return card.id;
    }));

    assert.equal(deck.length, 52);
    assert.equal(ids.size, 52);
    assert.equal(deck.filter(function (card) {
        return card.type === "UP";
    }).length, 28);
    assert.equal(deck.filter(function (card) {
        return card.type === "DOWN";
    }).length, 24);
});

test("可注入 RNG 的洗牌可复现，且不会丢牌或重复牌", function () {
    const original = Cards.createDeck();
    const first = Cards.shuffleDeck(original.slice(), Rng.createRng(2026));
    const second = Cards.shuffleDeck(Cards.createDeck(), Rng.createRng(2026));
    const third = Cards.shuffleDeck(Cards.createDeck(), Rng.createRng(2027));

    assert.deepEqual(
        first.map(function (card) { return card.id; }),
        second.map(function (card) { return card.id; })
    );
    assert.notDeepEqual(
        first.map(function (card) { return card.id; }),
        third.map(function (card) { return card.id; })
    );
    assert.deepEqual(
        first.map(function (card) { return card.id; }).sort(),
        original.map(function (card) { return card.id; }).sort()
    );
});
