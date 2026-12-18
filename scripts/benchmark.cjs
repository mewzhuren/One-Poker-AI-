"use strict";

// 用法：
//   node scripts/benchmark.cjs [局数]           各模型对简单基线的回归
//   node scripts/benchmark.cjs [局数] --matrix  另外输出模型之间的对战胜率矩阵
// 固定种子、无第三方依赖。AI 仍然只通过 getPlayerView 读取自己的视图。

const Engine = require("../js/engine.js");
const AI = require("../js/ai.js");
const Rng = require("../js/rng.js");
const Opponents = require("../js/opponents.js");

const args = process.argv.slice(2);
const matrixOnly = args.includes("--matrix-only");
const includeMatrix = args.includes("--matrix") || matrixOnly;
const positional = args.filter(function (arg) { return /^\d+$/.test(arg); });
const GAMES = Math.max(1, Number(positional[0]) || 160);
const MATRIX_GAMES = Math.max(1, Number(positional[1]) || Math.min(GAMES, 80));

function makeModelPolicy(modelId, seed) {
    const rng = Rng.createRng(seed);

    return {
        chooseCard: function (view) {
            return AI.chooseCard(view, modelId, rng);
        },
        chooseBet: function (view) {
            return AI.chooseBet(view, rng, modelId);
        }
    };
}

function makeRandomPolicy(seed) {
    const rng = Rng.createRng(seed);

    return {
        chooseCard: function (view) {
            return view.myHand[Math.floor(rng() * view.myHand.length)].id;
        },
        chooseBet: function (view) {
            return view.legalActions[Math.floor(rng() * view.legalActions.length)];
        }
    };
}

function makeFixedPolicy(mode) {
    return {
        chooseCard: function (view) {
            return view.myHand[0].id;
        },
        chooseBet: function (view) {
            if (mode === "raise" && view.legalActions.includes("RAISE")) {
                return "RAISE";
            }

            if (view.legalActions.includes("CHECK")) {
                return "CHECK";
            }

            if (view.legalActions.includes("CALL")) {
                return "CALL";
            }

            return view.legalActions[0];
        }
    };
}

function play(seed, playerPolicy, aiPolicy) {
    let state = Engine.createGame({ seed: seed });
    let guard = 0;

    while (state.phase !== "FINISHED") {
        if (++guard > 20000) {
            throw new Error("对局没有在预期步数内结束，seed=" + seed);
        }

        if (state.phase === "SELECT") {
            for (const seat of ["player", "ai"]) {
                if (state.selected[seat] !== null) {
                    continue;
                }

                const view = Engine.getPlayerView(state, seat);
                const policy = seat === "player" ? playerPolicy : aiPolicy;

                state = Engine.applyAction(state, {
                    type: "SELECT_CARD",
                    seat: seat,
                    cardId: policy.chooseCard(view)
                });
            }
        } else if (state.phase === "BETTING") {
            const seat = state.toAct;
            const view = Engine.getPlayerView(state, seat);
            const policy = seat === "player" ? playerPolicy : aiPolicy;

            state = Engine.applyAction(state, {
                type: policy.chooseBet(view),
                seat: seat
            });
        } else if (state.phase === "ROUND_END") {
            state = Engine.applyAction(state, { type: "NEXT_ROUND" });
        }
    }

    return state;
}

const baselineFactories = {
    random: function (seed) { return makeRandomPolicy(seed); },
    raise: function () { return makeFixedPolicy("raise"); },
    call: function () { return makeFixedPolicy("call"); }
};

function runAgainstBaseline(modelId, baselineName, games) {
    let aiWins = 0;
    let playerWins = 0;
    let ties = 0;
    let aiNet = 0;

    for (let seed = 1; seed <= games; seed++) {
        const state = play(
            seed * 1009,
            baselineFactories[baselineName](seed),
            makeModelPolicy(modelId, (seed * 7919) >>> 0)
        );

        if (state.finalWinner === "ai") {
            aiWins++;
        } else if (state.finalWinner === "player") {
            playerWins++;
        } else {
            ties++;
        }

        aiNet += state.chips.ai - 10;
    }

    return { aiWins, playerWins, ties, aiNet, games };
}

function percent(part, total) {
    return (part / total * 100).toFixed(1);
}

function headToHead(modelA, modelB, games) {
    // 两个座位各打一组，抵消初始先手带来的偏差。
    let winsA = 0;
    let winsB = 0;
    let ties = 0;

    for (let seed = 1; seed <= games; seed++) {
        const aAsAi = play(
            seed * 4099,
            makeModelPolicy(modelB, seed * 53 + 11),
            makeModelPolicy(modelA, seed * 97 + 29)
        );

        if (aAsAi.finalWinner === "ai") {
            winsA++;
        } else if (aAsAi.finalWinner === "player") {
            winsB++;
        } else {
            ties++;
        }

        const aAsPlayer = play(
            seed * 4099 + 2027,
            makeModelPolicy(modelA, seed * 53 + 101),
            makeModelPolicy(modelB, seed * 97 + 211)
        );

        if (aAsPlayer.finalWinner === "player") {
            winsA++;
        } else if (aAsPlayer.finalWinner === "ai") {
            winsB++;
        } else {
            ties++;
        }
    }

    return { winsA, winsB, ties, games: games * 2 };
}

if (!matrixOnly) {
    console.log("本地模拟（固定种子，仅供策略回归参考）");
    console.log("");

    const baselines = ["random", "raise", "call"];
    const baselineLabels = { random: "随机合法动作", raise: "永远加注", call: "永远过牌/跟注" };

    for (const opponent of Opponents.ROSTER) {
        console.log("【" + opponent.name + " / " + AI.PROFILES[opponent.model].label + "】");

        for (const baseline of baselines) {
            const result = runAgainstBaseline(opponent.model, baseline, GAMES);
            console.log(
                "  " + baselineLabels[baseline].padEnd(14, " ") +
                " AI 胜 " + percent(result.aiWins, GAMES).padStart(5) + "%" +
                "（" + result.aiWins + " 胜 / " + result.playerWins + " 负 / " + result.ties + " 平）" +
                "，平均净筹码 " + (result.aiNet / GAMES).toFixed(2)
            );
        }

        console.log("");
    }
}

if (includeMatrix) {
    const modelOrder = ["rookie", "accountant", "fallen", "trickster", "king"];
    console.log("两座位合计，每格为行模型对列模型的胜率（每对 " + MATRIX_GAMES * 2 + " 局）");
    console.log(["模型".padEnd(14, " ")].concat(modelOrder.map(function (id) {
        return id.padStart(10, " ");
    })).join(""));

    for (const row of modelOrder) {
        const cells = [];

        for (const column of modelOrder) {
            if (row === column) {
                cells.push("—".padStart(10, " "));
                continue;
            }

            const result = headToHead(row, column, MATRIX_GAMES);
            cells.push((percent(result.winsA, result.games) + "%").padStart(10, " "));
        }

        console.log(row.padEnd(14, " ") + cells.join(""));
    }
}
