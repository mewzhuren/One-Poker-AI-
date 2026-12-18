"use strict";

const Cards = require("../js/card.js");
const Engine = require("../js/engine.js");

function makeRiggedDeck(topCards) {
    const topIds = new Set(topCards.map(function (card) {
        return card.id;
    }));
    const rest = Cards.createDeck().filter(function (card) {
        return !topIds.has(card.id);
    });

    // drawCard 使用 pop；把第一个要抽的牌放到数组末尾。
    return rest.concat(topCards.slice().reverse());
}

function selectBoth(state, playerIndex, aiIndex) {
    const playerCard = state.hands.player[playerIndex || 0];
    const aiCard = state.hands.ai[aiIndex || 0];
    let next = Engine.applyAction(state, {
        type: "SELECT_CARD",
        seat: "player",
        cardId: playerCard.id
    });

    return Engine.applyAction(next, {
        type: "SELECT_CARD",
        seat: "ai",
        cardId: aiCard.id
    });
}

function act(state, type, seat) {
    return Engine.applyAction(state, {
        type: type,
        seat: seat
    });
}

module.exports = {
    makeRiggedDeck: makeRiggedDeck,
    selectBoth: selectBoth,
    act: act
};
