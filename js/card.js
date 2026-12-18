// ==========================================
// 扑克牌基础数据与纯工具函数
// ==========================================

(function (root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.OnePokerCards = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    const SUITS = ["spades", "hearts", "clubs", "diamonds"];

    const RANKS = [
        "2", "3", "4", "5", "6", "7",
        "8", "9", "10", "J", "Q", "K", "A"
    ];

    const UP_RANKS = new Set(["8", "9", "10", "J", "Q", "K", "A"]);

    const CARD_VALUES = {
        "2": 2,
        "3": 3,
        "4": 4,
        "5": 5,
        "6": 6,
        "7": 7,
        "8": 8,
        "9": 9,
        "10": 10,
        "J": 11,
        "Q": 12,
        "K": 13,
        "A": 14
    };

    const SUIT_SYMBOLS = {
        spades: "♠",
        hearts: "♥",
        clubs: "♣",
        diamonds: "♦"
    };

    function createCard(rank, suit) {
        if (!Object.prototype.hasOwnProperty.call(CARD_VALUES, rank)) {
            throw new Error("未知牌面：" + rank);
        }

        if (!SUITS.includes(suit)) {
            throw new Error("未知花色：" + suit);
        }

        return {
            id: suit + "-" + rank,
            rank: rank,
            suit: suit,
            type: UP_RANKS.has(rank) ? "UP" : "DOWN"
        };
    }

    function createDeck() {
        const deck = [];

        for (const suit of SUITS) {
            for (const rank of RANKS) {
                deck.push(createCard(rank, suit));
            }
        }

        return deck;
    }

    // Fisher-Yates。随机源可注入，方便测试、复盘，以及未来由服务端控制。
    function shuffleDeck(deck, rng) {
        const random = typeof rng === "function" ? rng : Math.random;

        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }

        return deck;
    }

    function drawCard(deck) {
        if (deck.length === 0) {
            return null;
        }

        return deck.pop();
    }

    function countCardTypes(hand) {
        let up = 0;
        let down = 0;

        for (const card of hand) {
            if (card.type === "UP") {
                up++;
            } else {
                down++;
            }
        }

        return {
            up: up,
            down: down
        };
    }

    function getSuitSymbol(suit) {
        return SUIT_SYMBOLS[suit];
    }

    function getSuitColor(suit) {
        return suit === "hearts" || suit === "diamonds" ? "red" : "black";
    }

    function getCardValue(card) {
        return CARD_VALUES[card.rank];
    }

    // 返回玩家视角的结果：WIN / LOSE / DRAW。
    // 花色不参与比较；同点数平局；唯一的例外是 2 击败 A。
    function compareCards(playerCard, aiCard) {
        if (playerCard.rank === aiCard.rank) {
            return "DRAW";
        }

        if (playerCard.rank === "2" && aiCard.rank === "A") {
            return "WIN";
        }

        if (playerCard.rank === "A" && aiCard.rank === "2") {
            return "LOSE";
        }

        return getCardValue(playerCard) > getCardValue(aiCard)
            ? "WIN"
            : "LOSE";
    }

    function getOtherSeat(seat) {
        if (seat === "player") {
            return "ai";
        }

        if (seat === "ai") {
            return "player";
        }

        throw new Error("未知座位：" + seat);
    }

    return {
        SUITS: SUITS,
        RANKS: RANKS,
        UP_RANKS: UP_RANKS,
        createCard: createCard,
        createDeck: createDeck,
        shuffleDeck: shuffleDeck,
        drawCard: drawCard,
        countCardTypes: countCardTypes,
        getSuitSymbol: getSuitSymbol,
        getSuitColor: getSuitColor,
        getCardValue: getCardValue,
        compareCards: compareCards,
        getOtherSeat: getOtherSeat
    };
});
