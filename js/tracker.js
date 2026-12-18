// ==========================================
// ONE POKER - 公开信息整理
// 记牌器只使用玩家视图：自己的手牌 + 已公开的出牌。
// 不会读取真实牌堆、对手暗牌或对手已经锁定但未公开的牌。
// ==========================================

(function (root, factory) {
    let api;

    if (typeof module === "object" && module.exports) {
        api = factory(require("./card.js"));
        module.exports = api;
    } else {
        api = factory(root.OnePokerCards);
        root.OnePokerTracker = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Cards) {
    "use strict";

    function cloneCard(card) {
        return {
            id: card.id,
            rank: card.rank,
            suit: card.suit,
            type: card.type
        };
    }

    // view.history 里每一条都是已经亮过牌的完整一轮，含双方打出的牌。
    // 保留的暗牌不在 history 中，因此不会进入“已公开”或“已见”。
    function analyze(view) {
        if (!view || typeof view !== "object" || !Array.isArray(view.myHand)) {
            throw new TypeError("无效的玩家视图");
        }

        const allCards = Cards.createDeck();
        const revealedById = new Map();
        const history = Array.isArray(view.history) ? view.history : [];

        for (const entry of history) {
            for (const card of [entry.playerCard, entry.aiCard]) {
                if (card && card.id && !revealedById.has(card.id)) {
                    revealedById.set(card.id, cloneCard(card));
                }
            }
        }

        // 正常引擎状态下 discardPile 是 history 的子集。这里兼容自定义视图：
        // 就算调用方只给了弃牌堆，也把它当作公开信息。
        for (const card of view.discardPile || []) {
            if (card && card.id && !revealedById.has(card.id)) {
                revealedById.set(card.id, cloneCard(card));
            }
        }

        const revealedCards = Array.from(revealedById.values());
        const seenIds = new Set();

        for (const card of view.myHand) {
            seenIds.add(card.id);
        }

        for (const card of revealedCards) {
            seenIds.add(card.id);
        }

        const unseenCards = allCards.filter(function (card) {
            return !seenIds.has(card.id);
        });
        const unseenByRank = Cards.RANKS.map(function (rank) {
            return {
                rank: rank,
                count: unseenCards.filter(function (card) {
                    return card.rank === rank;
                }).length
            };
        });
        const unseenByType = {
            up: unseenCards.filter(function (card) { return card.type === "UP"; }).length,
            down: unseenCards.filter(function (card) { return card.type === "DOWN"; }).length
        };

        // 这个数就是尚未发出的牌堆张数：整副牌 - 双方当前手牌 - 已进弃牌堆的牌。
        // 本轮刚打出的牌仍在各自手牌里，等 NEXT_ROUND 才会进入 discardPile，
        // 所以这里用 discardPile 而不是 history，正好覆盖两个阶段。
        const deckRemaining = Math.max(
            0,
            allCards.length -
                view.myHand.length -
                (view.opponentHandCount || 0) -
                (view.discardPile || []).length
        );

        return {
            totalCards: allCards.length,
            deckRemaining: deckRemaining,
            revealedCards: revealedCards,
            publicDiscardCount: revealedCards.length,
            seenCount: seenIds.size,
            unseenCount: unseenCards.length,
            unseenByRank: unseenByRank,
            unseenByType: unseenByType
        };
    }

    // 只把公开动作翻译成文字。SELECT_CARD 永远不包含具体牌面。
    function formatAction(entry, names) {
        const labels = names || {};
        const playerName = labels.player || "你";
        const aiName = labels.ai || "AI";
        const actor = entry.seat === "player" ? playerName : aiName;

        if (entry.type === "SELECT_CARD") {
            return actor + " 已锁定暗牌";
        }

        if (entry.type === "CHECK") {
            return actor + " 过牌";
        }

        if (entry.type === "CALL") {
            return actor + " 跟注 " + entry.amount + " 枚";
        }

        if (entry.type === "RAISE") {
            return actor + " 加注到 " + entry.to + " 枚（本次投入 " +
                entry.amount + " 枚）";
        }

        if (entry.type === "FOLD") {
            return actor + " 弃牌";
        }

        return actor + "：" + entry.type;
    }

    return {
        analyze: analyze,
        formatAction: formatAction
    };
});
