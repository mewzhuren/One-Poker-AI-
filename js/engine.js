// ==========================================
// ONE POKER - 纯规则引擎
// 不访问 DOM；输入状态和动作，返回新状态。
// ==========================================

(function (root, factory) {
    let api;

    if (typeof module === "object" && module.exports) {
        api = factory(require("./card.js"), require("./rng.js"));
        module.exports = api;
    } else {
        api = factory(root.OnePokerCards, root.OnePokerRng);
        root.OnePokerEngine = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Cards, Rng) {
    "use strict";

    const DEFAULT_CONFIG = Object.freeze({
        startingChips: 10,
        ante: 1,
        raiseSize: 1,
        maxRaises: 2
    });

    class RuleError extends Error {
        constructor(code, message) {
            super(message);
            this.name = "RuleError";
            this.code = code;
        }
    }

    function fail(code, message) {
        throw new RuleError(code, message);
    }

    function clone(value) {
        if (typeof structuredClone === "function") {
            return structuredClone(value);
        }

        return JSON.parse(JSON.stringify(value));
    }

    function assertSeat(seat) {
        if (seat !== "player" && seat !== "ai") {
            fail("BAD_SEAT", "未知座位：" + seat);
        }
    }

    function compareChips(state) {
        if (state.chips.player > state.chips.ai) {
            return "player";
        }

        if (state.chips.player < state.chips.ai) {
            return "ai";
        }

        return "tie";
    }

    function normalizeConfig(overrides) {
        const config = Object.assign({}, DEFAULT_CONFIG, overrides || {});

        for (const key of Object.keys(DEFAULT_CONFIG)) {
            const value = config[key];

            if (!Number.isInteger(value) || value < 0) {
                throw new RangeError("配置项 " + key + " 必须是非负整数");
            }
        }

        if (config.startingChips < config.ante) {
            throw new RangeError("初始筹码不能少于底注");
        }

        if (config.ante < 1 || config.raiseSize < 1 || config.maxRaises < 1) {
            throw new RangeError("底注、加注额和加注次数上限必须大于 0");
        }

        return config;
    }

    function getSelectedCard(state, seat) {
        assertSeat(seat);

        const cardId = state.selected[seat];

        if (!cardId) {
            return null;
        }

        return state.hands[seat].find(function (card) {
            return card.id === cardId;
        }) || null;
    }

    function getBettingOptions(state, seat) {
        assertSeat(seat);

        if (state.phase !== "BETTING") {
            return null;
        }

        const opponent = Cards.getOtherSeat(seat);
        const toCall = Math.max(0, state.currentBet - state.contributions[seat]);
        const raiseCost = toCall + state.raiseSize;
        const targetBet = state.currentBet + state.raiseSize;
        const canRaise = state.raisesUsed < state.maxRaises &&
            state.chips[seat] >= raiseCost &&
            // 不能下注超过对手能跟注的额度，避免需要边池。
            state.chips[opponent] >= state.raiseSize;

        return {
            toCall: toCall,
            callCost: toCall,
            raiseCost: raiseCost,
            raiseSize: state.raiseSize,
            targetBet: targetBet,
            raisesUsed: state.raisesUsed,
            raisesRemaining: Math.max(0, state.maxRaises - state.raisesUsed),
            canCheck: toCall === 0,
            canCall: toCall > 0 && state.chips[seat] >= toCall,
            canRaise: canRaise,
            canFold: toCall > 0
        };
    }

    function getLegalActions(state, seat) {
        assertSeat(seat);

        if (state.phase === "SELECT") {
            return state.selected[seat] === null ? ["SELECT_CARD"] : [];
        }

        if (state.phase === "BETTING") {
            if (state.toAct !== seat) {
                return [];
            }

            const options = getBettingOptions(state, seat);
            const actions = [];

            if (options.canCheck) {
                actions.push("CHECK");
            }

            if (options.canCall) {
                actions.push("CALL");
            }

            if (options.canRaise) {
                actions.push("RAISE");
            }

            if (options.canFold) {
                actions.push("FOLD");
            }

            return actions;
        }

        if (state.phase === "ROUND_END") {
            return ["NEXT_ROUND"];
        }

        return [];
    }

    function pushAction(state, entry) {
        state.actionLog.push(Object.assign({
            round: state.roundNumber
        }, entry));
    }

    function payAnteAndStartSelection(state) {
        if (state.chips.player < state.ante || state.chips.ai < state.ante) {
            fail("INSUFFICIENT_CHIPS", "筹码不足，无法支付底注");
        }

        state.chips.player -= state.ante;
        state.chips.ai -= state.ante;

        state.contributions = {
            player: state.ante,
            ai: state.ante
        };
        state.pot = state.ante * 2;
        state.currentBet = state.ante;
        state.raisesUsed = 0;
        state.lastAction = null;
        state.lastResult = null;
        state.selected = {
            player: null,
            ai: null
        };
        state.toAct = null;
        state.phase = "SELECT";
    }

    function createGame(options) {
        const settings = options || {};
        const config = normalizeConfig(settings.config);
        const seed = settings.seed === undefined
            ? Rng.randomSeed()
            : Number(settings.seed) >>> 0;

        let deck;

        if (Array.isArray(settings.deck)) {
            // 测试和复盘可通过 deck 注入固定顺序；普通对局始终洗牌。
            deck = settings.deck.map(function (card) {
                return Object.assign({}, card);
            });
        } else {
            deck = Cards.createDeck();
            Cards.shuffleDeck(deck, Rng.createRng(seed));
        }

        const hands = {
            player: [],
            ai: []
        };

        for (let i = 0; i < 2; i++) {
            const playerCard = Cards.drawCard(deck);
            const aiCard = Cards.drawCard(deck);

            if (!playerCard || !aiCard) {
                throw new RangeError("牌堆至少需要 4 张牌");
            }

            hands.player.push(playerCard);
            hands.ai.push(aiCard);
        }

        const state = {
            seed: seed,
            config: config,
            roundNumber: 1,
            firstSeat: "player",
            phase: "SELECT",
            deck: deck,
            discard: [],
            hands: hands,
            selected: {
                player: null,
                ai: null
            },
            chips: {
                player: config.startingChips,
                ai: config.startingChips
            },
            contributions: {
                player: 0,
                ai: 0
            },
            pot: 0,
            ante: config.ante,
            raiseSize: config.raiseSize,
            maxRaises: config.maxRaises,
            currentBet: 0,
            raisesUsed: 0,
            toAct: null,
            lastAction: null,
            lastResult: null,
            finalWinner: null,
            finishReason: null,
            history: [],
            actionLog: []
        };

        payAnteAndStartSelection(state);
        return state;
    }

    function applySelectCard(state, action) {
        if (state.phase !== "SELECT") {
            fail("WRONG_PHASE", "当前阶段不能选牌");
        }

        assertSeat(action.seat);

        if (state.selected[action.seat] !== null) {
            fail("ALREADY_SELECTED", "该座位已经选好牌");
        }

        const cardExists = state.hands[action.seat].some(function (card) {
            return card.id === action.cardId;
        });

        if (!cardExists) {
            fail("CARD_NOT_IN_HAND", "只能选择自己的手牌");
        }

        const next = clone(state);
        next.selected[action.seat] = action.cardId;

        // 动作日志只记录"谁选了牌"，不记录牌面，避免日志泄露暗牌。
        pushAction(next, {
            seat: action.seat,
            type: "SELECT_CARD"
        });

        if (next.selected.player !== null && next.selected.ai !== null) {
            next.phase = "BETTING";
            next.toAct = next.firstSeat;
            next.lastAction = null;
            next.raisesUsed = 0;
        }

        return next;
    }

    function finishRound(state, reason, foldedBy) {
        const playerCard = getSelectedCard(state, "player");
        const aiCard = getSelectedCard(state, "ai");

        if (!playerCard || !aiCard) {
            fail("MISSING_SELECTION", "双方必须都选择一张牌");
        }

        const comparison = Cards.compareCards(playerCard, aiCard);
        const pot = state.pot;
        const refunded = {
            player: 0,
            ai: 0
        };
        let winner;
        let potAwarded = 0;

        if (reason === "fold") {
            assertSeat(foldedBy);
            winner = Cards.getOtherSeat(foldedBy);
            state.chips[winner] += pot;
            potAwarded = pot;
        } else if (comparison === "WIN") {
            winner = "player";
            state.chips.player += pot;
            potAwarded = pot;
        } else if (comparison === "LOSE") {
            winner = "ai";
            state.chips.ai += pot;
            potAwarded = pot;
        } else {
            // 平局：双方退回各自本轮投入的筹码。
            winner = "tie";
            refunded.player = state.contributions.player;
            refunded.ai = state.contributions.ai;
            state.chips.player += refunded.player;
            state.chips.ai += refunded.ai;
        }

        state.pot = 0;
        state.toAct = null;
        state.lastResult = {
            round: state.roundNumber,
            reason: reason,
            foldedBy: reason === "fold" ? foldedBy : null,
            winner: winner,
            playerCard: Object.assign({}, playerCard),
            aiCard: Object.assign({}, aiCard),
            comparison: comparison,
            potAwarded: potAwarded,
            refunded: refunded
        };

        state.history.push(Object.assign({}, clone(state.lastResult), {
            chipsAfter: Object.assign({}, state.chips)
        }));

        state.finalWinner = null;
        state.finishReason = null;

        if (state.chips.player <= 0 || state.chips.ai <= 0) {
            state.phase = "FINISHED";
            state.finishReason = "bankrupt";
            state.finalWinner = compareChips(state);
        } else if (state.deck.length < 2) {
            state.phase = "FINISHED";
            state.finishReason = "deckExhausted";
            state.finalWinner = compareChips(state);
        } else {
            state.phase = "ROUND_END";
        }

        return state;
    }

    function applyBetAction(state, action) {
        if (state.phase !== "BETTING") {
            fail("WRONG_PHASE", "当前阶段不能下注");
        }

        assertSeat(action.seat);

        if (state.toAct !== action.seat) {
            fail("NOT_YOUR_TURN", "现在不是该座位的行动回合");
        }

        const legalActions = getLegalActions(state, action.seat);

        if (!legalActions.includes(action.type)) {
            fail("ILLEGAL_ACTION", "当前不能执行动作：" + action.type);
        }

        const seat = action.seat;
        const opponent = Cards.getOtherSeat(seat);
        const options = getBettingOptions(state, seat);
        const next = clone(state);

        if (action.type === "CHECK") {
            const previousAction = next.lastAction;
            next.lastAction = "check";
            pushAction(next, {
                seat: seat,
                type: "CHECK"
            });

            // 过牌后对方也过牌，或者跟注后原加注方选择过牌 → 摊牌。
            if (previousAction === "check" || previousAction === "call") {
                return finishRound(next, "showdown", null);
            }

            next.toAct = opponent;
            return next;
        }

        if (action.type === "CALL") {
            const amount = options.callCost;

            next.chips[seat] -= amount;
            next.contributions[seat] += amount;
            next.pot += amount;
            next.lastAction = "call";
            pushAction(next, {
                seat: seat,
                type: "CALL",
                amount: amount
            });

            // 跟注后，原加注方仍可再加注一次；若已不能加注，直接摊牌。
            const opponentOptions = getBettingOptions(next, opponent);

            if (opponentOptions.canRaise) {
                next.toAct = opponent;
                return next;
            }

            return finishRound(next, "showdown", null);
        }

        if (action.type === "RAISE") {
            const amount = options.raiseCost;

            next.chips[seat] -= amount;
            next.contributions[seat] += amount;
            next.pot += amount;
            next.currentBet = options.targetBet;
            next.raisesUsed += 1;
            next.lastAction = "raise";
            next.toAct = opponent;
            pushAction(next, {
                seat: seat,
                type: "RAISE",
                amount: amount,
                to: next.currentBet
            });

            return next;
        }

        // FOLD
        next.lastAction = "fold";
        pushAction(next, {
            seat: seat,
            type: "FOLD"
        });
        return finishRound(next, "fold", seat);
    }

    function applyNextRound(state) {
        if (state.phase !== "ROUND_END") {
            fail("WRONG_PHASE", "当前不能进入下一轮");
        }

        if (state.deck.length < 2) {
            fail("NOT_ENOUGH_CARDS", "牌堆不足以补牌");
        }

        const next = clone(state);
        const playerCard = getSelectedCard(next, "player");
        const aiCard = getSelectedCard(next, "ai");

        if (!playerCard || !aiCard) {
            fail("MISSING_SELECTION", "找不到本轮打出的牌");
        }

        for (const card of [playerCard, aiCard]) {
            const seat = next.hands.player.some(function (item) {
                return item.id === card.id;
            }) ? "player" : "ai";
            const index = next.hands[seat].findIndex(function (item) {
                return item.id === card.id;
            });

            next.hands[seat].splice(index, 1);
            next.discard.push(card);
        }

        // 上一轮赢家先补牌；平局时玩家先补。两张牌各归其位，不影响牌堆随机性。
        const drawOrder = next.lastResult.winner === "ai"
            ? ["ai", "player"]
            : ["player", "ai"];

        for (const seat of drawOrder) {
            const card = Cards.drawCard(next.deck);

            if (!card) {
                fail("NOT_ENOUGH_CARDS", "牌堆不足以补牌");
            }

            next.hands[seat].push(card);
        }

        next.roundNumber += 1;
        next.firstSeat = Cards.getOtherSeat(next.firstSeat);
        payAnteAndStartSelection(next);

        return next;
    }

    function applyAction(state, action) {
        if (!state || typeof state !== "object") {
            fail("BAD_STATE", "无效的游戏状态");
        }

        if (!action || typeof action.type !== "string") {
            fail("BAD_ACTION", "无效的动作");
        }

        if (action.type === "SELECT_CARD") {
            return applySelectCard(state, action);
        }

        if (action.type === "NEXT_ROUND") {
            return applyNextRound(state);
        }

        return applyBetAction(state, action);
    }

    function getPlayerView(state, seat) {
        assertSeat(seat);

        const opponent = Cards.getOtherSeat(seat);
        const mySelectedCard = getSelectedCard(state, seat);

        const view = {
            seat: seat,
            phase: state.phase,
            roundNumber: state.roundNumber,
            firstSeat: state.firstSeat,
            myHand: state.hands[seat],
            myCounts: Cards.countCardTypes(state.hands[seat]),
            mySelectedCardId: state.selected[seat],
            mySelectedCard: mySelectedCard,
            opponentHandCount: state.hands[opponent].length,
            opponentCounts: Cards.countCardTypes(state.hands[opponent]),
            // 只告诉客户端对手是否已经锁定，不暴露选了哪张牌。
            opponentReady: state.selected[opponent] !== null,
            chips: state.chips,
            contributions: state.contributions,
            pot: state.pot,
            ante: state.ante,
            raiseSize: state.raiseSize,
            maxRaises: state.maxRaises,
            currentBet: state.currentBet,
            raisesUsed: state.raisesUsed,
            toAct: state.toAct,
            lastAction: state.lastAction,
            lastResult: state.lastResult,
            finalWinner: state.finalWinner,
            finishReason: state.finishReason,
            legalActions: getLegalActions(state, seat),
            bettingOptions: getBettingOptions(state, seat),
            // 以下都是公开信息，可用于 AI 读牌，也方便以后接入回放。
            discardPile: state.discard,
            history: state.history,
            actionLog: state.actionLog
        };

        return clone(view);
    }

    return {
        DEFAULT_CONFIG: DEFAULT_CONFIG,
        RuleError: RuleError,
        createGame: createGame,
        applyAction: applyAction,
        getLegalActions: getLegalActions,
        getBettingOptions: getBettingOptions,
        getPlayerView: getPlayerView,
        getSelectedCard: getSelectedCard
    };
});
