// ==========================================
// ONE POKER - 连胜赛程状态（纯数据，不接触 DOM）
// 一场 engine 对局结束后，由这里决定连胜、清空和下一步。
// ==========================================

(function (root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.OnePokerRun = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    const RUN_STATUS = Object.freeze({
        PLAYING: "playing",
        DECIDING: "deciding",
        LOST: "lost",
        SETTLED: "settled",
        DRAW: "draw"
    });

    function createRun() {
        return {
            status: RUN_STATUS.PLAYING,
            streak: 0,
            opponentIndex: 0,
            matchesPlayed: 0,
            bestStreak: 0
        };
    }

    function assertRun(run) {
        if (!run || typeof run !== "object" || !Number.isInteger(run.streak)) {
            throw new TypeError("无效的连胜赛程状态");
        }
    }

    function assertPlaying(run) {
        assertRun(run);

        if (run.status !== RUN_STATUS.PLAYING) {
            throw new Error("当前没有进行中的对局");
        }
    }

    // winner 是 engine 的 finalWinner：player / ai / tie。
    // 胜利只加连胜并等待玩家决定；平局保留连胜与对手；失败把当前连胜清零。
    function completeMatch(run, winner) {
        assertPlaying(run);

        if (winner !== "player" && winner !== "ai" && winner !== "tie") {
            throw new RangeError("未知的对局结果：" + winner);
        }

        const matchesPlayed = run.matchesPlayed + 1;

        if (winner === "player") {
            const streak = run.streak + 1;

            return Object.assign({}, run, {
                status: RUN_STATUS.DECIDING,
                streak: streak,
                matchesPlayed: matchesPlayed,
                bestStreak: Math.max(run.bestStreak, streak),
                previousStreak: run.streak
            });
        }

        if (winner === "ai") {
            return Object.assign({}, run, {
                status: RUN_STATUS.LOST,
                streak: 0,
                matchesPlayed: matchesPlayed,
                previousStreak: run.streak
            });
        }

        return Object.assign({}, run, {
            status: RUN_STATUS.DRAW,
            matchesPlayed: matchesPlayed,
            previousStreak: run.streak
        });
    }

    function continueChallenge(run, rosterLength) {
        assertRun(run);

        if (run.status !== RUN_STATUS.DECIDING) {
            throw new Error("只有赢下一局后，才能继续挑战下一位");
        }

        if (!Number.isInteger(rosterLength) || rosterLength < 1) {
            throw new RangeError("对手名册不能为空");
        }

        return Object.assign({}, run, {
            status: RUN_STATUS.PLAYING,
            opponentIndex: (run.opponentIndex + 1) % rosterLength
        });
    }

    function settleChallenge(run) {
        assertRun(run);

        if (run.status !== RUN_STATUS.DECIDING) {
            throw new Error("只有赢下一局后，才能主动结算");
        }

        return Object.assign({}, run, {
            status: RUN_STATUS.SETTLED
        });
    }

    function retryDraw(run) {
        assertRun(run);

        if (run.status !== RUN_STATUS.DRAW) {
            throw new Error("当前不是平局待重赛状态");
        }

        return Object.assign({}, run, {
            status: RUN_STATUS.PLAYING
        });
    }

    return {
        RUN_STATUS: RUN_STATUS,
        createRun: createRun,
        completeMatch: completeMatch,
        continueChallenge: continueChallenge,
        settleChallenge: settleChallenge,
        retryDraw: retryDraw
    };
});
