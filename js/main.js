// ==========================================
// ONE POKER - 浏览器控制器
// 接收玩家输入、调度对手模型、渲染公开信息、处理连胜赛程与本地排行榜。
// 规则在 engine.js，AI 在 ai.js，赛程在 run.js，公开信息整理在 tracker.js。
// ==========================================

(function () {
    "use strict";

    const Cards = globalThis.OnePokerCards;
    const Engine = globalThis.OnePokerEngine;
    const AI = globalThis.OnePokerAI;
    const Rng = globalThis.OnePokerRng;
    const Opponents = globalThis.OnePokerOpponents;
    const Run = globalThis.OnePokerRun;
    const Tracker = globalThis.OnePokerTracker;
    const Leaderboard = globalThis.OnePokerLeaderboard;

    if (!Cards || !Engine || !AI || !Rng || !Opponents || !Run || !Tracker || !Leaderboard) {
        throw new Error("One Poker 脚本加载顺序不正确");
    }

    const AI_SELECTION_DELAY_MS = 450;
    const AI_BET_DELAY_MS = 650;
    const SUIT_NAMES = {
        spades: "黑桃",
        hearts: "红桃",
        clubs: "梅花",
        diamonds: "方块"
    };
    let gameState = null;
    let aiRandom = null;
    let generation = 0;
    let pendingAiTimer = null;
    let lastErrorMessage = "";
    let run = Run.createRun();
    let activeOpponent = Opponents.getOpponentAt(0);
    let boardStore = null;
    let profile = null;
    let intelTab = "actions";
    let lastFocusBeforeLeaderboard = null;

    const remoteLeaderboard = Leaderboard.createBilibiliAdapter();
    const ui = {};

    function getSafeStorage() {
        try {
            return window.localStorage;
        } catch (error) {
            return null;
        }
    }

    function cacheElements() {
        const ids = [
            "restart-button",
            "leaderboard-button",
            "streak-count",
            "peak-count",
            "schedule-cycle",
            "schedule-position",
            "roster-track",
            "opponent-title",
            "opponent-style",
            "ai-turn",
            "ai-chips",
            "ai-hand",
            "ai-card-info",
            "ai-played-label",
            "round-label",
            "pot",
            "bet-info",
            "ai-played",
            "player-played",
            "game-message",
            "next-round-button",
            "player-turn",
            "player-chips",
            "player-hand",
            "player-card-info",
            "self-nickname",
            "call-button",
            "raise-button",
            "fold-button",
            "deck-remaining",
            "discard-count",
            "unseen-count",
            "tab-button-actions",
            "tab-button-history",
            "tab-button-counter",
            "tab-actions",
            "tab-history",
            "tab-counter",
            "action-feed",
            "round-history",
            "deck-count-big",
            "unseen-type-summary",
            "unseen-grid",
            "discard-pile",
            "discard-pile-count",
            "result-modal",
            "result-eyebrow",
            "result-title",
            "result-hero-label",
            "result-hero-number",
            "result-hero-unit",
            "result-summary",
            "result-note",
            "result-actions",
            "leaderboard-modal",
            "leaderboard-close",
            "leaderboard-done-button",
            "peak-board",
            "settled-board",
            "leaderboard-source",
            "player-name-input",
            "save-name-button",
            "name-save-status"
        ];

        for (const id of ids) {
            const element = document.getElementById(id);

            if (!element) {
                throw new Error("页面缺少元素：" + id);
            }

            ui[id] = element;
        }
    }

    function formatCard(card) {
        return card.rank + Cards.getSuitSymbol(card.suit);
    }

    function countsText(counts) {
        return "UP：" + counts.up + " | DOWN：" + counts.down;
    }

    function faceUpMarkup(card) {
        return [
            '<span class="card-rank">' + card.rank + "</span>",
            '<span class="card-suit">' + Cards.getSuitSymbol(card.suit) + "</span>",
            '<span class="card-kind">' + card.type + "</span>"
        ].join("");
    }

    function cardAriaLabel(card) {
        return SUIT_NAMES[card.suit] + card.rank + "，" + card.type +
            (card.type === "UP" ? " 高牌" : " 低牌");
    }

    function fillFaceUp(element, card) {
        element.className = "card " + Cards.getSuitColor(card.suit);
        element.innerHTML = faceUpMarkup(card);
        element.setAttribute("aria-label", cardAriaLabel(card));
    }

    function fillCardBack(element) {
        element.className = "card back";
        element.textContent = "?";
        element.setAttribute("aria-label", "暗牌");
    }

    function makeHandCard(card, selected, selectable) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "card hand-card " + Cards.getSuitColor(card.suit) +
            (selected ? " selected" : "");
        button.dataset.cardId = card.id;
        button.disabled = !selectable;
        button.setAttribute("aria-pressed", selected ? "true" : "false");
        button.setAttribute(
            "aria-label",
            cardAriaLabel(card) + (selected ? "，已选中" : "")
        );
        button.innerHTML = faceUpMarkup(card);
        button.addEventListener("click", function () {
            handleSelectCard(card.id);
        });

        return button;
    }

    function makeCardBack() {
        const element = document.createElement("div");
        element.className = "card back";
        element.textContent = "?";
        element.setAttribute("aria-hidden", "true");
        return element;
    }

    function makeMiniCard(card) {
        const element = document.createElement("span");
        element.className = "mini-card " + Cards.getSuitColor(card.suit);
        element.textContent = formatCard(card);
        element.title = cardAriaLabel(card);
        return element;
    }

    function makeTextElement(tag, className, text) {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        return element;
    }

    function getOpponentName() {
        return activeOpponent.shortName;
    }

    function describeResult(result) {
        const playerCard = formatCard(result.playerCard);
        const aiCard = formatCard(result.aiCard);
        const opponentName = getOpponentName();

        if (result.reason === "fold") {
            const base = result.winner === "player"
                ? opponentName + " 弃牌，你赢得 " + result.potAwarded + " 枚筹码。"
                : "你弃牌，" + opponentName + " 赢得 " + result.potAwarded + " 枚筹码。";

            return base + " 亮牌：你 " + playerCard + "，" + opponentName + " " + aiCard + "。";
        }

        if (result.winner === "player") {
            return "摊牌：你的 " + playerCard + " 击败 " + opponentName + " 的 " + aiCard +
                "，你赢得 " + result.potAwarded + " 枚筹码。";
        }

        if (result.winner === "ai") {
            return "摊牌：" + opponentName + " 的 " + aiCard + " 击败你的 " + playerCard +
                "，" + opponentName + " 赢得 " + result.potAwarded + " 枚筹码。";
        }

        return "摊牌：你 " + playerCard + "，" + opponentName + " " + aiCard +
            "，点数相同。平局，双方各自收回本轮投入的筹码。";
    }

    function statusMessage(view) {
        const opponentName = getOpponentName();

        if (view.phase === "SELECT") {
            if (view.mySelectedCardId !== null) {
                return "手牌已锁定，等待 " + opponentName + " 选牌…";
            }

            if (view.opponentReady) {
                return opponentName + " 已选好牌。请选择本轮要打出的牌。";
            }

            return "请选择本轮要打出的牌。";
        }

        if (view.phase === "BETTING") {
            if (view.toAct === "ai") {
                return opponentName + " 正在思考…";
            }

            const options = view.bettingOptions;

            if (options.toCall === 0) {
                return options.canRaise
                    ? "轮到你行动：可以过牌，或加注 " + view.raiseSize + " 枚。"
                    : "轮到你行动：当前只能过牌。";
            }

            return options.canRaise
                ? "轮到你行动：跟注需要 " + options.callCost +
                    " 枚；也可以加注或弃牌。"
                : "轮到你行动：跟注需要 " + options.callCost + " 枚，或弃牌。";
        }

        if (view.phase === "ROUND_END") {
            return describeResult(view.lastResult) + " 点击「下一轮」继续。";
        }

        if (view.phase === "FINISHED") {
            let finalText;

            if (view.finishReason === "bankrupt") {
                if (view.finalWinner === "player") {
                    finalText = opponentName + " 的筹码已经用尽，你赢得了整场对局！";
                } else if (view.finalWinner === "ai") {
                    finalText = "你的筹码已经用尽，" + opponentName + " 赢得了整场对局。";
                } else {
                    finalText = "双方筹码同时用尽，整场对局平局。";
                }
            } else if (view.finalWinner === "player") {
                finalText = "牌堆不足，按筹码判定：你获胜！";
            } else if (view.finalWinner === "ai") {
                finalText = "牌堆不足，按筹码判定：" + opponentName + " 获胜。";
            } else {
                finalText = "牌堆不足，按筹码判定：双方平局。";
            }

            return "游戏结束！" + finalText;
        }

        return "";
    }

    function setTurnBadge(element, text, active) {
        element.textContent = text;
        element.className = "turn-indicator" + (active ? " active" : "");
    }

    function renderTurnBadges(view) {
        let playerText = "等待";
        let aiText = "等待";
        let playerActive = false;
        let aiActive = false;

        if (view.phase === "SELECT") {
            playerText = view.mySelectedCardId === null ? "请选牌" : "已选牌";
            aiText = view.opponentReady ? "已选牌" : "选牌中";
            playerActive = view.mySelectedCardId === null;
            aiActive = !view.opponentReady;
        } else if (view.phase === "BETTING") {
            playerText = view.toAct === "player" ? "行动中" : "等待";
            aiText = view.toAct === "ai" ? "思考中" : "等待";
            playerActive = view.toAct === "player";
            aiActive = view.toAct === "ai";
        } else if (view.phase === "ROUND_END") {
            playerText = "本轮结束";
            aiText = "本轮结束";
        } else if (view.phase === "FINISHED") {
            playerText = "对局结束";
            aiText = "对局结束";
        }

        setTurnBadge(ui["player-turn"], playerText, playerActive);
        setTurnBadge(ui["ai-turn"], aiText, aiActive);
    }

    function renderHands(view) {
        ui["player-hand"].replaceChildren();

        for (const card of view.myHand) {
            const selected = view.mySelectedCardId === card.id &&
                (view.phase === "SELECT" || view.phase === "BETTING");
            const selectable = view.phase === "SELECT" &&
                view.mySelectedCardId === null;

            ui["player-hand"].appendChild(
                makeHandCard(card, selected, selectable)
            );
        }

        ui["ai-hand"].replaceChildren();

        for (let i = 0; i < view.opponentHandCount; i++) {
            ui["ai-hand"].appendChild(makeCardBack());
        }
    }

    function renderPlayedCards(view) {
        if (view.lastResult) {
            fillFaceUp(ui["player-played"], view.lastResult.playerCard);
            fillFaceUp(ui["ai-played"], view.lastResult.aiCard);
            return;
        }

        fillCardBack(ui["player-played"]);
        fillCardBack(ui["ai-played"]);
    }

    function setButtonVisibility(button, visible) {
        button.hidden = !visible;
        button.disabled = !visible;
    }

    function renderControls(view) {
        const isHumanTurn = view.phase === "BETTING" &&
            view.toAct === "player";
        const options = isHumanTurn ? view.bettingOptions : null;
        const legal = view.legalActions || [];
        const showCall = Boolean(options) &&
            (legal.includes("CHECK") || legal.includes("CALL"));
        const showRaise = Boolean(options) && legal.includes("RAISE");
        const showFold = Boolean(options) && legal.includes("FOLD");

        setButtonVisibility(ui["call-button"], showCall);
        setButtonVisibility(ui["raise-button"], showRaise);
        setButtonVisibility(ui["fold-button"], showFold);

        if (showCall) {
            ui["call-button"].textContent = options.canCheck
                ? "过牌"
                : "跟注（" + options.callCost + "）";
        }

        if (showRaise) {
            ui["raise-button"].textContent =
                "加注（投入 " + options.raiseCost + "）";
            ui["raise-button"].title = "在当前下注基础上再加 " +
                view.raiseSize + " 枚；投入额已包含跟注部分";
        }

        setButtonVisibility(
            ui["next-round-button"],
            view.phase === "ROUND_END"
        );
    }

    function setChipValue(element, value) {
        const valueElement = element.querySelector(".chips-value");
        valueElement.textContent = String(value);
    }

    function difficultyText(difficulty) {
        return "●".repeat(difficulty) + "○".repeat(Opponents.MAX_DIFFICULTY - difficulty);
    }

    function renderRosterTrack(schedule) {
        const track = ui["roster-track"];
        track.replaceChildren();
        track.setAttribute(
            "aria-label",
            "对手顺序：" + Opponents.ROSTER.map(function (item) { return item.name; }).join("，再回到")
        );

        for (let i = 0; i < Opponents.ROSTER.length; i++) {
            const opponent = Opponents.ROSTER[i];
            const node = document.createElement("span");
            let state = "";

            if (i < schedule.position - 1) {
                state = " passed";
            } else if (i === schedule.position - 1) {
                state = " current";
            }

            node.className = "roster-node" + state +
                (opponent.id === "king" ? " boss" : "");
            node.textContent = opponent.shortName;
            node.title = opponent.name + " · " + opponent.style;
            track.appendChild(node);
        }
    }

    function renderHud() {
        const peakEntry = boardStore.getPlayerEntry("peak", profile.id);
        const schedule = Opponents.getScheduleInfo(run.opponentIndex);

        ui["streak-count"].textContent = String(run.streak);
        ui["peak-count"].textContent = String(peakEntry ? peakEntry.score : 0);
        ui["schedule-cycle"].textContent = "第 " + schedule.cycle + " 巡";
        ui["schedule-position"].textContent = "对手 " + schedule.position + " / " + schedule.total;
        renderRosterTrack(schedule);
    }

    function renderIdentities() {
        ui["opponent-title"].textContent = activeOpponent.name;
        ui["opponent-style"].textContent = activeOpponent.style + " · 难度 " +
            difficultyText(activeOpponent.difficulty) + " · " + activeOpponent.tagline;
        ui["ai-hand"].setAttribute("aria-label", activeOpponent.name + " 的手牌");
        ui["ai-played-label"].textContent = activeOpponent.shortName;
        ui["self-nickname"].textContent = profile.name;
    }

    function getSeatNames() {
        return {
            player: "你",
            ai: activeOpponent.shortName
        };
    }

    function renderActionFeed(view) {
        const feed = ui["action-feed"];
        const log = view.actionLog || [];
        const names = getSeatNames();

        feed.replaceChildren();

        if (log.length === 0) {
            feed.appendChild(makeTextElement("li", "empty-row", "还没有人行动。"));
            return;
        }

        for (const entry of log) {
            const item = document.createElement("li");
            item.className = "action-item " + (entry.seat === "player" ? "self" : "opponent") +
                (entry.type === "SELECT_CARD" ? " hidden-selection" : "");
            item.appendChild(makeTextElement("span", "action-round", "第 " + entry.round + " 轮"));
            item.appendChild(makeTextElement("span", "action-text", Tracker.formatAction(entry, names)));
            feed.appendChild(item);
        }

        feed.scrollTop = feed.scrollHeight;
    }

    function historyOutcomeClass(entry) {
        if (entry.winner === "player") {
            return "win";
        }

        if (entry.winner === "ai") {
            return "lose";
        }

        return "tie";
    }

    function historyOutcomeText(entry) {
        const shortName = activeOpponent.shortName;

        if (entry.winner === "player") {
            return "你赢";
        }

        if (entry.winner === "ai") {
            return shortName + " 赢";
        }

        return "平局";
    }

    function historyDetailText(entry) {
        const shortName = activeOpponent.shortName;
        let reason;
        let settlement;

        if (entry.reason === "fold") {
            reason = (entry.foldedBy === "player" ? "你" : shortName) + "弃牌";
        } else {
            reason = entry.comparison === "DRAW" ? "摊牌 · 同点数" : "摊牌";
        }

        if (entry.winner === "tie") {
            settlement = "各自收回投入 " + entry.refunded.player + " 枚";
        } else {
            settlement = "夺得底池 " + entry.potAwarded + " 枚";
        }

        return reason + " · " + settlement + " · 结算后 " + entry.chipsAfter.player +
            " : " + entry.chipsAfter.ai;
    }

    function renderRoundHistory(view) {
        const list = ui["round-history"];
        const history = view.history || [];
        const shortName = activeOpponent.shortName;

        list.replaceChildren();

        if (history.length === 0) {
            list.appendChild(makeTextElement(
                "li",
                "empty-row",
                "第一轮尚未结算。已公开的出牌会在这里逐轮留下记录。"
            ));
            return;
        }

        const newestFirst = history.slice().reverse();

        for (const entry of newestFirst) {
            const item = document.createElement("li");
            item.className = "history-item " + historyOutcomeClass(entry);

            const heading = document.createElement("div");
            heading.className = "history-heading";
            heading.appendChild(makeTextElement("span", "history-round", "第 " + entry.round + " 轮"));
            heading.appendChild(makeTextElement("span", "history-outcome", historyOutcomeText(entry)));

            const cards = document.createElement("div");
            cards.className = "history-cards";

            const playerSide = document.createElement("span");
            playerSide.className = "history-side";
            playerSide.appendChild(makeTextElement("small", "", "你"));
            playerSide.appendChild(makeMiniCard(entry.playerCard));

            const aiSide = document.createElement("span");
            aiSide.className = "history-side";
            aiSide.appendChild(makeTextElement("small", "", shortName));
            aiSide.appendChild(makeMiniCard(entry.aiCard));

            cards.appendChild(playerSide);
            cards.appendChild(makeTextElement("span", "history-vs", "VS"));
            cards.appendChild(aiSide);

            heading.appendChild(cards);
            item.appendChild(heading);
            item.appendChild(makeTextElement("p", "history-detail", historyDetailText(entry)));
            list.appendChild(item);
        }
    }

    function renderCounter(view, analysis) {
        ui["deck-count-big"].textContent = String(analysis.deckRemaining);
        ui["unseen-type-summary"].replaceChildren(
            makeTextElement("span", "type-pill up", "UP " + analysis.unseenByType.up + " 张"),
            makeTextElement("span", "type-pill down", "DOWN " + analysis.unseenByType.down + " 张")
        );

        ui["unseen-grid"].replaceChildren();

        for (const item of analysis.unseenByRank) {
            const cell = document.createElement("div");
            cell.className = "rank-cell" + (item.count === 0 ? " empty" : "");
            cell.appendChild(makeTextElement("span", "rank-cell-rank", item.rank));
            cell.appendChild(makeTextElement("strong", "rank-cell-count", "×" + item.count));
            cell.title = item.rank + " 还有 " + item.count + " 张未见";
            ui["unseen-grid"].appendChild(cell);
        }

        ui["discard-pile"].replaceChildren();
        ui["discard-pile-count"].textContent = "（已公开 " + analysis.publicDiscardCount + " 张）";

        if (analysis.revealedCards.length === 0) {
            ui["discard-pile"].appendChild(makeTextElement(
                "span",
                "empty-inline",
                "还没有公开弃牌。第一轮亮牌后会出现在这里。"
            ));
        } else {
            for (const card of analysis.revealedCards) {
                ui["discard-pile"].appendChild(makeMiniCard(card));
            }
        }

        ui["discard-count"].textContent = String(analysis.publicDiscardCount);
        ui["deck-remaining"].textContent = String(analysis.deckRemaining);
        ui["unseen-count"].textContent = String(analysis.unseenCount);
        ui["discard-pile"].setAttribute(
            "aria-label",
            "弃牌堆，已公开 " + analysis.publicDiscardCount + " 张"
        );
        ui["unseen-grid"].setAttribute(
            "aria-label",
            "未见牌分布：按牌点计数；总计 " + analysis.unseenCount + " 张"
        );
    }

    function renderIntel(view) {
        const analysis = Tracker.analyze(view);

        renderActionFeed(view);
        renderRoundHistory(view);
        renderCounter(view, analysis);
    }

    function render() {
        if (!gameState) {
            return;
        }

        const view = Engine.getPlayerView(gameState, "player");

        renderHud();
        renderIdentities();

        ui["round-label"].textContent = "第 " + view.roundNumber + " 轮";
        ui["pot"].textContent = "底池：" + view.pot;
        ui["bet-info"].textContent = view.phase === "BETTING" || view.phase === "ROUND_END"
            ? "当前下注 " + view.currentBet + " · 已加注 " + view.raisesUsed + " / " + view.maxRaises
            : "底注 " + view.ante + " · 每轮最多加注 " + view.maxRaises + " 次";
        setChipValue(ui["player-chips"], view.chips.player);
        setChipValue(ui["ai-chips"], view.chips.ai);
        ui["player-card-info"].textContent = countsText(view.myCounts);
        ui["ai-card-info"].textContent = countsText(view.opponentCounts);

        renderHands(view);
        renderPlayedCards(view);
        renderTurnBadges(view);
        renderControls(view);
        renderIntel(view);

        ui["game-message"].textContent = lastErrorMessage ||
            statusMessage(view);
        ui["restart-button"].textContent = "重新开始";
    }

    function renderBoardList(listElement, entries, boardId) {
        listElement.replaceChildren();

        if (entries.length === 0) {
            const emptyText = boardId === "peak"
                ? "榜上无人。赢下一局，就在这里刻下名字。"
                : "还没有人主动收手。赢后选择「见好就收」，才能登榜。";
            listElement.appendChild(makeTextElement("li", "board-empty", emptyText));
            return;
        }

        entries.slice(0, 10).forEach(function (entry, index) {
            const item = document.createElement("li");
            item.className = "board-row" +
                (entry.playerId === profile.id ? " is-self" : "") +
                (index === 0 ? " top-one" : "");

            item.appendChild(makeTextElement("span", "board-rank", String(index + 1)));
            item.appendChild(makeTextElement("span", "board-name", entry.name));
            item.appendChild(makeTextElement("span", "board-score", entry.score + " 连胜"));

            if (entry.playerId === profile.id) {
                item.appendChild(makeTextElement("span", "board-self-tag", "你"));
            }

            listElement.appendChild(item);
        });
    }

    function renderLeaderboard() {
        renderBoardList(ui["peak-board"], boardStore.getBoard("peak"), "peak");
        renderBoardList(ui["settled-board"], boardStore.getBoard("settled"), "settled");
        ui["leaderboard-source"].textContent = remoteLeaderboard.ready
            ? "本地榜（仅此浏览器） · Bilibili 全网榜已配置"
            : "本地榜（仅此浏览器保存） · Bilibili 全网榜接口已预留，待授权接入";
        ui["player-name-input"].value = profile.name;
    }

    function updateModalLock() {
        const anyOpen = !ui["result-modal"].hidden || !ui["leaderboard-modal"].hidden;
        document.body.classList.toggle("modal-open", anyOpen);
    }

    function getPlayerRank(boardId) {
        const entries = boardStore.getBoard(boardId);

        for (let i = 0; i < entries.length; i++) {
            if (entries[i].playerId === profile.id) {
                return i + 1;
            }
        }

        return null;
    }

    function resultActionButton(id, label, className, handler) {
        const button = document.createElement("button");
        button.type = "button";
        button.id = id;
        button.className = className;
        button.textContent = label;
        button.addEventListener("click", handler);
        return button;
    }

    function renderResultModal() {
        const status = run.status;

        if (!gameState || gameState.phase !== "FINISHED" ||
            status === Run.RUN_STATUS.PLAYING) {
            return;
        }

        const eyebrow = ui["result-eyebrow"];
        const title = ui["result-title"];
        const heroLabel = ui["result-hero-label"];
        const heroNumber = ui["result-hero-number"];
        const heroUnit = ui["result-hero-unit"];
        const summary = ui["result-summary"];
        const note = ui["result-note"];
        const actions = ui["result-actions"];
        const card = ui["result-modal"].querySelector(".result-card");

        actions.replaceChildren();
        card.className = "modal-card result-card";

        if (status === Run.RUN_STATUS.DECIDING) {
            const nextOpponent = Opponents.getOpponentAt(
                (run.opponentIndex + 1) % Opponents.ROSTER.length
            );
            const peakEntry = boardStore.getPlayerEntry("peak", profile.id);
            const rank = getPlayerRank("peak");

            card.classList.add("tone-win");
            eyebrow.textContent = "对局胜利 · 第 " + run.matchesPlayed + " 场";
            title.textContent = "击败 " + activeOpponent.name;
            heroLabel.textContent = "当前连胜";
            heroNumber.textContent = String(run.streak);
            heroUnit.textContent = "场";
            summary.textContent = "下一位守擂者：" + nextOpponent.name + " · " +
                nextOpponent.style + "。继续挑战，还是把胜利带走？";
            note.textContent = "最高连胜已写入「破阵榜」" +
                (peakEntry ? "：当前纪录 " + peakEntry.score + " 连胜" : "") +
                (rank ? "，第 " + rank + " 名。" : "。");
            actions.appendChild(resultActionButton(
                "result-continue-button",
                "继续挑战 · " + nextOpponent.shortName,
                "primary-button",
                handleContinueChallenge
            ));
            actions.appendChild(resultActionButton(
                "result-settle-button",
                "见好就收 · 结算 " + run.streak + " 连胜",
                "controls-button secondary-button",
                handleSettleChallenge
            ));
            actions.appendChild(resultActionButton(
                "result-leaderboard-button",
                "查看双榜",
                "text-button",
                openLeaderboard
            ));
        } else if (status === Run.RUN_STATUS.SETTLED) {
            const settledEntry = boardStore.getPlayerEntry("settled", profile.id);
            const settledRank = getPlayerRank("settled");
            const peakEntry = boardStore.getPlayerEntry("peak", profile.id);

            card.classList.add("tone-settled");
            eyebrow.textContent = "主动结算 · 知止榜";
            title.textContent = "见好就收";
            heroLabel.textContent = "带走胜利";
            heroNumber.textContent = String(run.streak);
            heroUnit.textContent = "连胜";
            summary.textContent = "你带着 " + run.streak + " 连胜离席。知止榜已记下这一笔。";
            note.textContent = "「知止榜」记录：主动结算最高 " +
                (settledEntry ? settledEntry.score : run.streak) + " 连胜" +
                (settledRank ? "，第 " + settledRank + " 名。" : "。") +
                (peakEntry ? " 你的破阵峰值 " + peakEntry.score + " 连胜也会保留。" : "");
            actions.appendChild(resultActionButton(
                "result-new-run-button",
                "开始新一轮",
                "primary-button",
                beginNewRun
            ));
            actions.appendChild(resultActionButton(
                "result-leaderboard-button",
                "查看双榜",
                "text-button",
                openLeaderboard
            ));
        } else if (status === Run.RUN_STATUS.LOST) {
            card.classList.add("tone-loss");
            eyebrow.textContent = "对局失败 · 第 " + run.matchesPlayed + " 场";
            title.textContent = run.previousStreak > 0 ? "连胜终止" : "首战失利";
            heroLabel.textContent = "本次最高连胜";
            heroNumber.textContent = String(run.bestStreak);
            heroUnit.textContent = "场";
            summary.textContent = run.previousStreak > 0
                ? "你输给了 " + activeOpponent.name + "，当前连胜归零。"
                : "你输给了 " + activeOpponent.name + "。下一局，重新来过。";
            note.textContent = run.bestStreak > 0
                ? "你在本次挑战达到过的 " + run.bestStreak +
                    " 连胜已留在「破阵榜」，不会因失败而抹去。"
                : "「破阵榜」还在等你的第一场胜利。";
            actions.appendChild(resultActionButton(
                "result-new-run-button",
                "重新开始",
                "primary-button",
                beginNewRun
            ));
            actions.appendChild(resultActionButton(
                "result-leaderboard-button",
                "查看双榜",
                "text-button",
                openLeaderboard
            ));
        } else if (status === Run.RUN_STATUS.DRAW) {
            card.classList.add("tone-draw");
            eyebrow.textContent = "对局平局 · 第 " + run.matchesPlayed + " 场";
            title.textContent = "平局，再战一场";
            heroLabel.textContent = "连胜保留";
            heroNumber.textContent = String(run.streak);
            heroUnit.textContent = "场";
            summary.textContent = "牌堆见底，双方筹码相同。" + activeOpponent.name + " 与你互不相让。";
            note.textContent = "平局不计胜场、不清零连胜；重赛仍由同一位对手守擂。";
            actions.appendChild(resultActionButton(
                "result-retry-button",
                "再战 " + activeOpponent.shortName,
                "primary-button",
                handleRetryDraw
            ));
            actions.appendChild(resultActionButton(
                "result-leaderboard-button",
                "查看双榜",
                "text-button",
                openLeaderboard
            ));
        }
    }

    function openResultModal() {
        ui["result-modal"].hidden = false;
        updateModalLock();
        const primary = ui["result-actions"].querySelector(".primary-button");

        if (primary) {
            primary.focus();
        }
    }

    function openLeaderboard() {
        lastFocusBeforeLeaderboard = document.activeElement;
        renderLeaderboard();
        ui["leaderboard-modal"].hidden = false;
        ui["leaderboard-button"].setAttribute("aria-expanded", "true");
        ui["name-save-status"].textContent = "";
        updateModalLock();
        ui["leaderboard-close"].focus();
    }

    function closeLeaderboard() {
        if (ui["leaderboard-modal"].hidden) {
            return;
        }

        ui["leaderboard-modal"].hidden = true;
        ui["leaderboard-button"].setAttribute("aria-expanded", "false");
        updateModalLock();

        if (lastFocusBeforeLeaderboard && typeof lastFocusBeforeLeaderboard.focus === "function") {
            lastFocusBeforeLeaderboard.focus();
        }
    }

    function clearPendingAi() {
        if (pendingAiTimer !== null) {
            clearTimeout(pendingAiTimer);
            pendingAiTimer = null;
        }
    }

    function reportError(error) {
        console.error(error);
        lastErrorMessage = "操作失败：" + (error && error.message
            ? error.message
            : "未知错误");
        render();
    }

    // 一次比赛刚进入 FINISHED 时调用；由 run.status 防止重复结算。
    function resolveFinishedMatch() {
        if (!gameState || gameState.phase !== "FINISHED" ||
            run.status !== Run.RUN_STATUS.PLAYING) {
            return false;
        }

        const winner = gameState.finalWinner || "tie";
        run = Run.completeMatch(run, winner);

        if (run.status === Run.RUN_STATUS.DECIDING) {
            boardStore.recordPeak({
                playerId: profile.id,
                name: profile.name,
                score: run.streak
            });
        }

        return true;
    }

    function handleStateChanged() {
        let justFinished = false;

        try {
            justFinished = resolveFinishedMatch();
        } catch (error) {
            console.error(error);
            lastErrorMessage = "榜单记录失败：" + (error && error.message
                ? error.message
                : "未知错误");
        }

        render();

        if (justFinished) {
            renderResultModal();
            openResultModal();
        }
    }

    function getActiveModel() {
        return activeOpponent.model;
    }

    function performAiTurn() {
        if (!gameState) {
            return;
        }

        try {
            if (gameState.phase === "SELECT" && gameState.selected.ai === null) {
                const view = Engine.getPlayerView(gameState, "ai");
                const cardId = AI.chooseCard(view, getActiveModel(), aiRandom);

                gameState = Engine.applyAction(gameState, {
                    type: "SELECT_CARD",
                    seat: "ai",
                    cardId: cardId
                });
                lastErrorMessage = "";
                handleStateChanged();
                scheduleAiTurn();
                return;
            }

            if (gameState.phase === "BETTING" && gameState.toAct === "ai") {
                const view = Engine.getPlayerView(gameState, "ai");
                const action = AI.chooseBet(view, aiRandom, getActiveModel());

                gameState = Engine.applyAction(gameState, {
                    type: action,
                    seat: "ai"
                });
                lastErrorMessage = "";
                handleStateChanged();
                scheduleAiTurn();
            }
        } catch (error) {
            reportError(error);
        }
    }

    function scheduleAiTurn() {
        clearPendingAi();

        if (!gameState) {
            return;
        }

        let delay = null;

        if (gameState.phase === "SELECT" && gameState.selected.ai === null) {
            delay = AI_SELECTION_DELAY_MS;
        } else if (
            gameState.phase === "BETTING" &&
            gameState.toAct === "ai"
        ) {
            delay = AI_BET_DELAY_MS;
        }

        if (delay === null) {
            return;
        }

        const scheduledGeneration = generation;

        pendingAiTimer = setTimeout(function () {
            pendingAiTimer = null;

            if (scheduledGeneration !== generation) {
                return;
            }

            performAiTurn();
        }, delay);
    }

    function submitAction(action) {
        if (!gameState) {
            return;
        }

        try {
            gameState = Engine.applyAction(gameState, action);
            lastErrorMessage = "";
            handleStateChanged();
            scheduleAiTurn();
        } catch (error) {
            reportError(error);
        }
    }

    function getHumanView() {
        return gameState ? Engine.getPlayerView(gameState, "player") : null;
    }

    function handleSelectCard(cardId) {
        const view = getHumanView();

        if (
            !view ||
            view.phase !== "SELECT" ||
            view.mySelectedCardId !== null ||
            !view.legalActions.includes("SELECT_CARD")
        ) {
            return;
        }

        submitAction({
            type: "SELECT_CARD",
            seat: "player",
            cardId: cardId
        });
    }

    function handleBetAction(actionType) {
        const view = getHumanView();

        if (
            !view ||
            view.phase !== "BETTING" ||
            view.toAct !== "player" ||
            !view.legalActions.includes(actionType)
        ) {
            return;
        }

        submitAction({
            type: actionType,
            seat: "player"
        });
    }

    function handleCallOrCheck() {
        const view = getHumanView();

        if (
            !view ||
            view.phase !== "BETTING" ||
            view.toAct !== "player" ||
            !view.bettingOptions
        ) {
            return;
        }

        handleBetAction(view.bettingOptions.canCheck ? "CHECK" : "CALL");
    }

    function handleNextRound() {
        const view = getHumanView();

        if (!view || !view.legalActions.includes("NEXT_ROUND")) {
            return;
        }

        submitAction({
            type: "NEXT_ROUND"
        });
    }

    function hashText(text) {
        let hash = 2166136261;

        for (let i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }

        return hash >>> 0;
    }

    function launchMatch() {
        clearPendingAi();
        generation += 1;
        lastErrorMessage = "";
        activeOpponent = Opponents.getOpponentAt(run.opponentIndex);

        const seed = Rng.randomSeed() >>> 0;
        gameState = Engine.createGame({ seed: seed });
        aiRandom = Rng.createRng(
            (seed ^ 0x9E3779B9 ^ hashText(activeOpponent.id)) >>> 0
        );

        ui["result-modal"].hidden = true;
        updateModalLock();
        render();
        scheduleAiTurn();
    }

    function beginNewRun() {
        run = Run.createRun();
        launchMatch();
    }

    function handleContinueChallenge() {
        if (run.status !== Run.RUN_STATUS.DECIDING) {
            return;
        }

        run = Run.continueChallenge(run, Opponents.ROSTER.length);
        launchMatch();
    }

    function handleSettleChallenge() {
        if (run.status !== Run.RUN_STATUS.DECIDING) {
            return;
        }

        run = Run.settleChallenge(run);
        boardStore.recordSettled({
            playerId: profile.id,
            name: profile.name,
            score: run.streak
        });
        render();
        renderResultModal();
        openResultModal();
    }

    function handleRetryDraw() {
        if (run.status !== Run.RUN_STATUS.DRAW) {
            return;
        }

        run = Run.retryDraw(run);
        launchMatch();
    }

    function handleRestartButton() {
        if (run.status === Run.RUN_STATUS.PLAYING && run.streak > 0) {
            const confirmed = window.confirm(
                "重新开始会清空当前 " + run.streak +
                " 场连胜；已经写入破阵榜的峰值仍会保留。确定吗？"
            );

            if (!confirmed) {
                return;
            }
        }

        beginNewRun();
    }

    function handleSaveName() {
        profile = boardStore.setProfileName(ui["player-name-input"].value);
        ui["player-name-input"].value = profile.name;
        render();
        renderLeaderboard();
        ui["name-save-status"].textContent = "昵称已更新为「" + profile.name + "」";
    }

    function setIntelTab(tab) {
        if (tab !== "actions" && tab !== "history" && tab !== "counter") {
            return;
        }

        intelTab = tab;
        const tabs = {
            actions: { button: ui["tab-button-actions"], panel: ui["tab-actions"] },
            history: { button: ui["tab-button-history"], panel: ui["tab-history"] },
            counter: { button: ui["tab-button-counter"], panel: ui["tab-counter"] }
        };

        for (const name of Object.keys(tabs)) {
            const selected = name === intelTab;
            tabs[name].button.setAttribute("aria-selected", selected ? "true" : "false");
            tabs[name].button.tabIndex = selected ? 0 : -1;
            tabs[name].panel.hidden = !selected;
        }
    }

    function bindEvents() {
        ui["call-button"].addEventListener("click", handleCallOrCheck);
        ui["raise-button"].addEventListener("click", function () {
            handleBetAction("RAISE");
        });
        ui["fold-button"].addEventListener("click", function () {
            handleBetAction("FOLD");
        });
        ui["next-round-button"].addEventListener("click", handleNextRound);
        ui["restart-button"].addEventListener("click", handleRestartButton);
        ui["leaderboard-button"].addEventListener("click", openLeaderboard);
        ui["leaderboard-close"].addEventListener("click", closeLeaderboard);
        ui["leaderboard-done-button"].addEventListener("click", closeLeaderboard);
        ui["save-name-button"].addEventListener("click", handleSaveName);
        ui["player-name-input"].addEventListener("keydown", function (event) {
            if (event.key === "Enter") {
                event.preventDefault();
                handleSaveName();
            }
        });
        ui["leaderboard-modal"].addEventListener("click", function (event) {
            if (event.target === ui["leaderboard-modal"]) {
                closeLeaderboard();
            }
        });
        ui["tab-button-actions"].addEventListener("click", function () {
            setIntelTab("actions");
        });
        ui["tab-button-history"].addEventListener("click", function () {
            setIntelTab("history");
        });
        ui["tab-button-counter"].addEventListener("click", function () {
            setIntelTab("counter");
        });
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !ui["leaderboard-modal"].hidden) {
                closeLeaderboard();
            }
        });
    }

    function init() {
        cacheElements();
        boardStore = Leaderboard.createLocalStore(getSafeStorage());
        profile = boardStore.getProfile();
        run = Run.createRun();
        activeOpponent = Opponents.getOpponentAt(run.opponentIndex);
        bindEvents();
        setIntelTab("actions");
        renderLeaderboard();
        launchMatch();
    }

    init();
})();
