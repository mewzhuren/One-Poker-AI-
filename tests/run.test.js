"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Run = require("../js/run.js");

test("连胜赛程初始为进行中、零连胜，第一位对手待战", function () {
    const run = Run.createRun();

    assert.deepEqual(run, {
        status: Run.RUN_STATUS.PLAYING,
        streak: 0,
        opponentIndex: 0,
        matchesPlayed: 0,
        bestStreak: 0
    });
    assert.notEqual(Run.createRun(), run, "每次应返回独立的赛程状态");
});

test("胜利只把连胜加一并进入待决策，必须由玩家选择继续或收手", function () {
    const start = Run.createRun();
    const won = Run.completeMatch(start, "player");

    assert.equal(won.status, Run.RUN_STATUS.DECIDING);
    assert.equal(won.streak, 1);
    assert.equal(won.bestStreak, 1);
    assert.equal(won.previousStreak, 0);
    assert.equal(won.matchesPlayed, 1);
    assert.equal(won.opponentIndex, 0, "胜利后先不换对手，等待玩家决定");
    assert.equal(start.status, Run.RUN_STATUS.PLAYING, "原状态不能被修改");
    assert.equal(start.streak, 0);

    const continued = Run.continueChallenge(won, 5);

    assert.equal(continued.status, Run.RUN_STATUS.PLAYING);
    assert.equal(continued.streak, 1);
    assert.equal(continued.bestStreak, 1);
    assert.equal(continued.opponentIndex, 1);
    assert.equal(won.opponentIndex, 0, "继续挑战同样不能修改传入状态");
});

test("失败会清零当前连胜与当前峰值，但保留本次挑战的最高纪录供榜单记录", function () {
    let run = Run.createRun();
    run = Run.completeMatch(run, "player");
    run = Run.continueChallenge(run, 5);
    run = Run.completeMatch(run, "player");
    run = Run.continueChallenge(run, 5);
    run = Run.completeMatch(run, "ai");

    assert.equal(run.status, Run.RUN_STATUS.LOST);
    assert.equal(run.streak, 0);
    assert.equal(run.bestStreak, 2);
    assert.equal(run.previousStreak, 2);
    assert.equal(run.matchesPlayed, 3);
    assert.equal(run.opponentIndex, 2, "失败不会跳过当前对手");
    assert.throws(function () { Run.continueChallenge(run, 5); }, /只有赢下一局后/);
    assert.throws(function () { Run.settleChallenge(run); }, /只有赢下一局后/);
    assert.throws(function () { Run.retryDraw(run); }, /当前不是平局待重赛状态/);
});

test("见好就收只允许在胜利后，结算后保留连胜且不能再次继续", function () {
    let run = Run.completeMatch(Run.createRun(), "player");
    run = Run.continueChallenge(run, 5);
    run = Run.completeMatch(run, "player");
    run = Run.settleChallenge(run);

    assert.equal(run.status, Run.RUN_STATUS.SETTLED);
    assert.equal(run.streak, 2);
    assert.equal(run.bestStreak, 2);
    assert.equal(run.matchesPlayed, 2);
    assert.throws(function () { Run.continueChallenge(run, 5); }, /只有赢下一局后/);
    assert.throws(function () { Run.settleChallenge(run); }, /只有赢下一局后/);
    assert.throws(function () { Run.completeMatch(run, "player"); }, /当前没有进行中的对局/);
    assert.throws(function () { Run.settleChallenge(Run.createRun()); }, /只有赢下一局后/);
});

test("平局不计胜场、不清零也不提高连胜，重赛仍是同一位对手", function () {
    let run = Run.completeMatch(Run.createRun(), "player");
    run = Run.continueChallenge(run, 5);
    run = Run.completeMatch(run, "tie");

    assert.equal(run.status, Run.RUN_STATUS.DRAW);
    assert.equal(run.streak, 1);
    assert.equal(run.bestStreak, 1);
    assert.equal(run.previousStreak, 1);
    assert.equal(run.matchesPlayed, 2);
    assert.equal(run.opponentIndex, 1);
    assert.throws(function () { Run.continueChallenge(run, 5); }, /只有赢下一局后/);
    assert.throws(function () { Run.settleChallenge(run); }, /只有赢下一局后/);

    const retried = Run.retryDraw(run);

    assert.equal(retried.status, Run.RUN_STATUS.PLAYING);
    assert.equal(retried.streak, 1);
    assert.equal(retried.bestStreak, 1);
    assert.equal(retried.opponentIndex, 1);
    assert.equal(retried.matchesPlayed, 2);
});

test("名册循环：赌王战之后进入下一巡并回到最弱的阿柴", function () {
    let run = Run.createRun();

    for (let i = 0; i < 5; i++) {
        run = Run.completeMatch(run, "player");
        run = Run.continueChallenge(run, 5);
    }

    assert.equal(run.opponentIndex, 0);
    assert.equal(run.streak, 5);
    assert.equal(run.bestStreak, 5);
    assert.equal(run.matchesPlayed, 5);
    assert.equal(run.status, Run.RUN_STATUS.PLAYING);
});

test("赛程状态拒绝未知结果、无效名册长度和非法状态", function () {
    const playing = Run.createRun();

    assert.throws(function () { Run.completeMatch(playing, "draw"); }, /未知的对局结果/);
    assert.throws(function () { Run.completeMatch(null, "player"); }, /无效的连胜赛程状态/);
    assert.throws(function () { Run.continueChallenge(playing, 5); }, /只有赢下一局后/);
    assert.throws(function () { Run.retryDraw(playing); }, /当前不是平局待重赛状态/);
    assert.throws(function () { Run.settleChallenge(playing); }, /只有赢下一局后/);

    const decided = Run.completeMatch(playing, "player");

    assert.throws(function () { Run.continueChallenge(decided, 0); }, /对手名册不能为空/);
    assert.throws(function () { Run.continueChallenge(decided, 2.5); }, /对手名册不能为空/);
    assert.throws(function () { Run.completeMatch(decided, "player"); }, /当前没有进行中的对局/);
});
