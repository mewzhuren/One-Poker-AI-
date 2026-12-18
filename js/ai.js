// ==========================================
// ONE POKER - 对手模型
// 所有策略只读取当前座位的 PlayerView，不接触牌堆、随机种子或对手暗牌。
//  - legacy  : 基础胜率 + 底池赔率的可调参数模型（老秦 / 灰原）
//  - naive   : 直觉派新手（阿柴）
//  - adaptive: 读牌范围、行动历史与对手倾向模型（白狐 / 黑曜）
// ==========================================

(function (root, factory) {
    let api;

    if (typeof module === "object" && module.exports) {
        api = factory(require("./card.js"));
        module.exports = api;
    } else {
        api = factory(root.OnePokerCards);
        root.OnePokerAI = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Cards) {
    "use strict";

    const DEFAULT_PROFILE = Object.freeze({
        // 无人加注时，胜率超过此值就主动加注。
        openingRaiseThreshold: 0.64,
        // 面对加注时，只有更强的牌才再加注。
        facingRaiseThreshold: 0.74,
        // 胜率高于底池赔率这么多时才跟注，避免边缘跟注。
        callMargin: 0.015,
        // 价值加注并非 100% 执行，避免完全可预测。
        valueRaiseProbability: 0.82,
        // 无人下注时的低频诈唬。
        bluffChance: 0.10,
        bluffEquityThreshold: 0.34,
        // 面对下注时更少诈唬，且只考虑非常弱但尚可一搏的牌。
        facingBluffChance: 0.04
    });

    const ADAPTIVE_DEFAULTS = Object.freeze({
        futureValueWeight: 0.24,
        foldExploit: 0.35
    });

    const PROFILES = Object.freeze({
        rookie: Object.freeze({
            id: "rookie",
            label: "直觉新手",
            strategy: "naive",
            cardMode: "random",
            naiveRaiseThreshold: 0.82,
            naiveRaiseProbability: 0.55,
            naiveLooseCall: 0.14
        }),
        accountant: Object.freeze(Object.assign({
            id: "accountant",
            label: "精算模型",
            strategy: "legacy",
            cardMode: "greedy"
        }, DEFAULT_PROFILE)),
        trickster: Object.freeze({
            id: "trickster",
            label: "千面模型",
            strategy: "adaptive",
            cardMode: "smart",
            futureValueWeight: 0.22,
            openingRaiseThreshold: 0.62,
            facingRaiseThreshold: 0.71,
            callMargin: 0.02,
            valueRaiseProbability: 0.84,
            bluffChance: 0.16,
            bluffEquityThreshold: 0.35,
            facingBluffChance: 0.06,
            foldExploit: 0.35
        }),
        king: Object.freeze({
            id: "king",
            label: "读心模型",
            strategy: "adaptive",
            cardMode: "smart",
            futureValueWeight: 0.30,
            openingRaiseThreshold: 0.58,
            facingRaiseThreshold: 0.68,
            callMargin: 0.025,
            valueRaiseProbability: 0.92,
            bluffChance: 0.13,
            bluffEquityThreshold: 0.37,
            facingBluffChance: 0.08,
            foldExploit: 0.55
        }),
        // 赌王之后出现的回落对手。它仍是老派的精算模型，但更犹豫、更容易被读懂。
        fallen: Object.freeze({
            id: "fallen",
            label: "迟滞模型",
            strategy: "legacy",
            cardMode: "greedy",
            openingRaiseThreshold: 0.70,
            facingRaiseThreshold: 0.82,
            callMargin: -0.03,
            valueRaiseProbability: 0.62,
            bluffChance: 0.12,
            bluffEquityThreshold: 0.36,
            facingBluffChance: 0.05
        })
    });

    function clamp(value, minimum, maximum) {
        return Math.max(minimum, Math.min(maximum, value));
    }

    function resolveProfile(profile) {
        if (typeof profile === "string") {
            if (!Object.prototype.hasOwnProperty.call(PROFILES, profile)) {
                throw new RangeError("未知的 AI 模型：" + profile);
            }

            return PROFILES[profile];
        }

        if (profile && typeof profile === "object") {
            if (profile.strategy === "adaptive") {
                return Object.assign({}, DEFAULT_PROFILE, ADAPTIVE_DEFAULTS, profile);
            }

            return Object.assign({}, DEFAULT_PROFILE, profile);
        }

        return Object.assign({ strategy: "legacy", cardMode: "greedy" }, DEFAULT_PROFILE);
    }

    function getProfile(profile) {
        return Object.assign({}, resolveProfile(profile));
    }

    function assertView(view) {
        if (!view || typeof view !== "object" || !Array.isArray(view.myHand)) {
            throw new TypeError("无效的玩家视图");
        }
    }

    // 从公开信息推算对手还没有亮出的牌：
    // 整副牌 - 自己的手牌 - 已经公开弃掉的牌。
    // 对手手牌、牌堆剩余牌都在这个集合里；AI 不读取真实牌堆顺序。
    function getUnseenCards(view) {
        const knownIds = new Set();

        for (const card of view.myHand || []) {
            knownIds.add(card.id);
        }

        for (const card of view.discardPile || []) {
            knownIds.add(card.id);
        }

        return Cards.createDeck().filter(function (card) {
            return !knownIds.has(card.id);
        });
    }

    // 基础模型（也用于老秦与灰原）：按对手 UP/DOWN 数量加权的期望胜率。
    // WIN 计 1，DRAW 计 0.5，LOSE 计 0。
    function estimateEquity(card, view) {
        assertView(view);

        if (!card) {
            return 0;
        }

        const unseen = getUnseenCards(view);
        const unseenUp = unseen.filter(function (item) {
            return item.type === "UP";
        });
        const unseenDown = unseen.filter(function (item) {
            return item.type === "DOWN";
        });

        const upWeight = ((view.opponentCounts && view.opponentCounts.up) || 0) / 2;
        const downWeight = ((view.opponentCounts && view.opponentCounts.down) || 0) / 2;

        let totalWeight = 0;
        let wins = 0;
        let draws = 0;

        function accumulate(pool, weight) {
            if (weight <= 0) {
                return;
            }

            for (const opponentCard of pool) {
                const result = Cards.compareCards(card, opponentCard);

                totalWeight += weight;

                if (result === "WIN") {
                    wins += weight;
                } else if (result === "DRAW") {
                    draws += weight;
                }
            }
        }

        accumulate(unseenUp, upWeight);
        accumulate(unseenDown, downWeight);

        // 兼容不完整的自定义视图：没有可用信息时退回五五开。
        if (totalWeight === 0) {
            return 0.5;
        }

        return (wins + draws * 0.5) / totalWeight;
    }

    const rawStrengthCache = new Map();

    // 一张牌面对全副牌中随机一张牌的先天强度，范围 [0, 1]。
    // 只用于把已经亮出的历史牌归类成“强牌加注 / 弱牌加注”，不用于偷看暗牌。
    function estimateRawStrength(card) {
        if (!card || !card.id || !card.rank) {
            return 0;
        }

        if (rawStrengthCache.has(card.id)) {
            return rawStrengthCache.get(card.id);
        }

        let wins = 0;
        let draws = 0;
        let total = 0;

        for (const other of Cards.createDeck()) {
            if (other.id === card.id) {
                continue;
            }

            total += 1;
            const outcome = Cards.compareCards(card, other);

            if (outcome === "WIN") {
                wins += 1;
            } else if (outcome === "DRAW") {
                draws += 1;
            }
        }

        const value = total === 0 ? 0.5 : (wins + draws * 0.5) / total;
        rawStrengthCache.set(card.id, value);
        return value;
    }

    function normalizePower(card) {
        return clamp((estimateRawStrength(card) - 0.08) / 0.8, 0, 1);
    }

    function ownSeat(view) {
        return view.seat === "player" ? "player" : "ai";
    }

    function getCurrentOpponentActions(view) {
        const opponent = Cards.getOtherSeat(ownSeat(view));
        const round = view.roundNumber === undefined ? 1 : view.roundNumber;

        return (view.actionLog || []).filter(function (entry) {
            return entry.round === round &&
                entry.seat === opponent &&
                (entry.type === "CHECK" || entry.type === "CALL" ||
                    entry.type === "RAISE" || entry.type === "FOLD");
        });
    }

    // 只从已经摊牌的历史里读取对手选择过的牌与当时的下注动作。
    // 返回的统计是带先验的估计，样本少时会自然回到默认值。
    function collectOpponentStats(view) {
        assertView(view);

        const seat = ownSeat(view);
        const opponent = Cards.getOtherSeat(seat);
        const history = Array.isArray(view.history) ? view.history : [];
        const log = Array.isArray(view.actionLog) ? view.actionLog : [];
        let raiseRounds = 0;
        let weakRaiseRounds = 0;
        let facedRounds = 0;
        let folds = 0;

        for (const result of history) {
            const actions = log.filter(function (entry) {
                return entry.round === result.round && entry.seat === opponent;
            });
            const raised = actions.some(function (entry) {
                return entry.type === "RAISE";
            });

            if (raised) {
                raiseRounds += 1;
                const opponentCard = seat === "ai" ? result.playerCard : result.aiCard;

                if (opponentCard && estimateRawStrength(opponentCard) < 0.42) {
                    weakRaiseRounds += 1;
                }
            }

            const facedBet = actions.some(function (entry) {
                return entry.type === "CALL" || entry.type === "FOLD";
            });

            if (facedBet) {
                facedRounds += 1;

                if (actions.some(function (entry) { return entry.type === "FOLD"; })) {
                    folds += 1;
                }
            }
        }

        return {
            raiseRounds: raiseRounds,
            weakRaiseRounds: weakRaiseRounds,
            facedRounds: facedRounds,
            folds: folds,
            // Beta 先验：没有历史时约有 12.5% 的加注会被当作弱牌/诈唬，不会被噪声带跑。
            bluffRate: clamp((weakRaiseRounds + 1) / (raiseRounds + 8), 0.05, 0.45),
            foldRate: clamp((folds + 1) / (facedRounds + 3), 0.08, 0.85)
        };
    }

    // 读牌范围版本：先按对手两张手牌的真实 UP/DOWN 构成给出每张未见牌的先验，
    // 再根据对手本轮已经做出的动作调整权重。
    // 例：对手加注 → 强牌在范围里权重更高，但历史显示他常拿弱牌加注时，
    // 这个“信用折扣”会变小，于是不会对他的每次加注都过度弃牌。
    function estimateRangeEquity(card, view) {
        assertView(view);

        if (!card) {
            return 0;
        }

        const unseen = getUnseenCards(view);
        const upPool = unseen.filter(function (item) { return item.type === "UP"; });
        const downPool = unseen.filter(function (item) { return item.type === "DOWN"; });
        const counts = view.opponentCounts || {};
        const upWeight = Math.max(0, Number(counts.up) || 0) / 2;
        const downWeight = Math.max(0, Number(counts.down) || 0) / 2;
        const hasTypeInfo = upWeight > 0 || downWeight > 0;
        const stats = collectOpponentStats(view);
        const actions = getCurrentOpponentActions(view);
        let raises = 0;
        let calls = 0;
        let checks = 0;

        for (const action of actions) {
            if (action.type === "RAISE") {
                raises += 1;
            } else if (action.type === "CALL") {
                calls += 1;
            } else if (action.type === "CHECK") {
                checks += 1;
            }
        }

        let totalWeight = 0;
        let wins = 0;
        let draws = 0;

        for (const opponentCard of unseen) {
            let prior = 1;

            if (hasTypeInfo) {
                prior = opponentCard.type === "UP"
                    ? upWeight / upPool.length
                    : downWeight / downPool.length;
            }

            if (prior <= 0) {
                continue;
            }

            const power = normalizePower(opponentCard);
            let likelihood = 1;

            if (raises > 0) {
                const strong = 0.15 + 1.15 * power;
                const raiseLikelihood = stats.bluffRate +
                    (1 - stats.bluffRate) * strong;
                likelihood *= Math.pow(raiseLikelihood, raises);
            }

            if (calls > 0) {
                likelihood *= Math.pow(0.72 + 0.42 * power, calls);
            }

            if (checks > 0) {
                likelihood *= Math.pow(1.04 - 0.34 * power, checks);
            }

            const weight = prior * likelihood;
            const outcome = Cards.compareCards(card, opponentCard);

            totalWeight += weight;

            if (outcome === "WIN") {
                wins += weight;
            } else if (outcome === "DRAW") {
                draws += weight;
            }
        }

        if (totalWeight <= 0) {
            return estimateEquity(card, view);
        }

        return (wins + draws * 0.5) / totalWeight;
    }

    function estimateUniformEquity(card, pool) {
        if (!card || pool.length === 0) {
            return 0.5;
        }

        let wins = 0;
        let draws = 0;

        for (const other of pool) {
            const outcome = Cards.compareCards(card, other);

            if (outcome === "WIN") {
                wins += 1;
            } else if (outcome === "DRAW") {
                draws += 1;
            }
        }

        return (wins + draws * 0.5) / pool.length;
    }

    function chooseGreedyCard(view) {
        let bestCard = view.myHand[0];
        let bestEquity = estimateEquity(bestCard, view);

        for (let i = 1; i < view.myHand.length; i++) {
            const card = view.myHand[i];
            const equity = estimateEquity(card, view);

            if (equity > bestEquity + 1e-9) {
                bestCard = card;
                bestEquity = equity;
            }
        }

        return bestCard.id;
    }

    // 读牌模型的选牌：这一张牌当前的胜率 + 把另一张牌留到下轮的期权价值。
    function chooseSmartCard(view, config) {
        const unseen = getUnseenCards(view);
        const weight = Number.isFinite(config.futureValueWeight)
            ? config.futureValueWeight
            : ADAPTIVE_DEFAULTS.futureValueWeight;
        let bestCard = view.myHand[0];
        let bestScore = -Infinity;

        for (const card of view.myHand) {
            const other = view.myHand.find(function (item) {
                return item.id !== card.id;
            }) || null;
            const immediate = estimateRangeEquity(card, view);
            const future = other ? estimateUniformEquity(other, unseen) : 0;
            const score = immediate + weight * future;

            if (score > bestScore + 1e-9) {
                bestScore = score;
                bestCard = card;
            }
        }

        return bestCard.id;
    }

    function chooseCard(view, profile, rng) {
        assertView(view);

        if (view.myHand.length === 0) {
            throw new Error("AI 没有手牌");
        }

        // 兼容 chooseCard(view, rng) 的调用方式。
        if (typeof profile === "function") {
            rng = profile;
            profile = undefined;
        }

        const config = resolveProfile(profile);
        const random = typeof rng === "function" ? rng : Math.random;

        if (config.cardMode === "random") {
            return view.myHand[Math.floor(random() * view.myHand.length)].id;
        }

        if (config.cardMode === "smart") {
            return chooseSmartCard(view, config);
        }

        return chooseGreedyCard(view);
    }

    function chooseNaiveBet(view, random, config) {
        const legal = view.legalActions || [];
        const options = view.bettingOptions;
        const equity = estimateEquity(view.mySelectedCard, view);
        const toCall = options.toCall;

        if (legal.includes("RAISE") && toCall === 0) {
            if (
                equity >= config.naiveRaiseThreshold &&
                random() < config.naiveRaiseProbability
            ) {
                return "RAISE";
            }
        }

        if (legal.includes("RAISE") && toCall > 0) {
            // 新手只会拿特别强的牌再加注，而且很少这么做。
            if (
                equity >= config.naiveRaiseThreshold + 0.08 &&
                random() < config.naiveRaiseProbability * 0.5
            ) {
                return "RAISE";
            }
        }

        if (legal.includes("CALL")) {
            const potOdds = toCall / (view.pot + toCall);

            // 新手不太会算底池赔率，容易多跟一点。
            if (equity + config.naiveLooseCall >= potOdds) {
                return "CALL";
            }
        }

        if (legal.includes("CHECK")) {
            return "CHECK";
        }

        if (legal.includes("CALL")) {
            return "CALL";
        }

        if (legal.includes("FOLD")) {
            return "FOLD";
        }

        return legal[0];
    }

    function chooseLegacyBet(view, random, config) {
        const legal = view.legalActions || [];
        const options = view.bettingOptions;
        const equity = estimateEquity(view.mySelectedCard, view);
        const toCall = options.toCall;
        const canRaise = legal.includes("RAISE");
        const canCall = legal.includes("CALL");
        const canCheck = legal.includes("CHECK");

        if (toCall === 0) {
            if (canRaise) {
                if (
                    equity >= config.openingRaiseThreshold &&
                    random() < config.valueRaiseProbability
                ) {
                    return "RAISE";
                }

                if (
                    equity < config.bluffEquityThreshold &&
                    random() < config.bluffChance
                ) {
                    return "RAISE";
                }
            }

            if (canCheck) {
                return "CHECK";
            }
        }

        if (canRaise) {
            if (
                equity >= config.facingRaiseThreshold &&
                random() < config.valueRaiseProbability
            ) {
                return "RAISE";
            }

            const potOdds = toCall / (view.pot + toCall);

            if (
                equity < potOdds &&
                random() < config.facingBluffChance
            ) {
                return "RAISE";
            }
        }

        if (canCall) {
            const potOdds = toCall / (view.pot + toCall);

            if (equity + config.callMargin >= potOdds) {
                return "CALL";
            }
        }

        if (legal.includes("FOLD")) {
            return "FOLD";
        }

        if (canCheck) {
            return "CHECK";
        }

        if (canCall) {
            return "CALL";
        }

        return legal[0];
    }

    function chooseAdaptiveBet(view, random, config) {
        const legal = view.legalActions || [];
        const options = view.bettingOptions;
        const equity = estimateRangeEquity(view.mySelectedCard, view);
        const stats = collectOpponentStats(view);
        const toCall = options.toCall;
        const canRaise = legal.includes("RAISE");
        const canCall = legal.includes("CALL");
        const canCheck = legal.includes("CHECK");
        const potOdds = toCall > 0 ? toCall / (view.pot + toCall) : 0;

        // 越常对我们弃牌的对手，越值得用更宽的范围施压；
        // 面对从不弃牌的跟注站则收回诈唬频率。
        const foldEdge = Math.max(0, stats.foldRate - 0.32);
        const bluffChance = clamp(
            config.bluffChance + (config.foldExploit || 0) * foldEdge,
            0.02,
            0.45
        );
        const bluffRaiseChance = clamp(
            config.facingBluffChance + (config.foldExploit || 0) * foldEdge * 0.5,
            0,
            0.2
        );
        const aggressiveOpponent = stats.bluffRate > 0.18;
        const valueRaiseChance = clamp(
            config.valueRaiseProbability + (aggressiveOpponent ? 0.03 : 0),
            0,
            1
        );

        if (toCall === 0) {
            if (canRaise) {
                if (equity >= config.openingRaiseThreshold &&
                    random() < valueRaiseChance) {
                    return "RAISE";
                }

                if (equity < config.bluffEquityThreshold &&
                    random() < bluffChance) {
                    return "RAISE";
                }
            }

            if (canCheck) {
                return "CHECK";
            }
        }

        if (canRaise) {
            if (equity >= config.facingRaiseThreshold &&
                random() < valueRaiseChance) {
                return "RAISE";
            }

            if (equity < potOdds && random() < bluffRaiseChance) {
                return "RAISE";
            }
        }

        if (canCall) {
            // 这里的 equity 已经是对手当前行动范围下的后验胜率。
            if (equity + config.callMargin >= potOdds) {
                return "CALL";
            }
        }

        if (legal.includes("FOLD")) {
            return "FOLD";
        }

        if (canCheck) {
            return "CHECK";
        }

        if (canCall) {
            return "CALL";
        }

        return legal[0];
    }

    function chooseBet(view, rng, profile) {
        assertView(view);

        const legal = view.legalActions || [];
        const options = view.bettingOptions;

        if (legal.length === 0 || !options || !view.mySelectedCard) {
            throw new Error("当前没有可执行的 AI 下注动作");
        }

        const config = resolveProfile(profile);
        const random = typeof rng === "function" ? rng : Math.random;

        if (config.strategy === "naive") {
            return chooseNaiveBet(view, random, config);
        }

        if (config.strategy === "adaptive") {
            return chooseAdaptiveBet(view, random, config);
        }

        return chooseLegacyBet(view, random, config);
    }

    return {
        DEFAULT_PROFILE: DEFAULT_PROFILE,
        PROFILES: PROFILES,
        getProfile: getProfile,
        getUnseenCards: getUnseenCards,
        estimateEquity: estimateEquity,
        estimateRangeEquity: estimateRangeEquity,
        estimateRawStrength: estimateRawStrength,
        collectOpponentStats: collectOpponentStats,
        chooseCard: chooseCard,
        chooseBet: chooseBet
    };
});
