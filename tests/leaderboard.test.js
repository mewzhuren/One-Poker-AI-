"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Leaderboard = require("../js/leaderboard.js");

function fixedId(id) {
    return function () { return id; };
}

test("双榜定义与默认身份：本地榜名为破阵榜和知止榜", function () {
    assert.equal(Leaderboard.STORAGE_KEY, "onePoker.leaderboards.v1");
    assert.equal(Leaderboard.DEFAULT_NAME, "无名赌徒");
    assert.equal(Leaderboard.MAX_NAME_LENGTH, 12);
    assert.deepEqual(Object.keys(Leaderboard.BOARDS), ["peak", "settled"]);
    assert.equal(Leaderboard.BOARDS.peak.name, "破阵榜");
    assert.equal(Leaderboard.BOARDS.peak.subtitle, "最高连胜");
    assert.equal(Leaderboard.BOARDS.settled.name, "知止榜");
    assert.equal(Leaderboard.BOARDS.settled.subtitle, "主动结算");

    const store = Leaderboard.createLocalStore(Leaderboard.createMemoryStorage(), {
        now: function () { return 1000; },
        createId: fixedId("player-local")
    });
    assert.deepEqual(store.getProfile(), { id: "player-local", name: "无名赌徒" });
    assert.deepEqual(store.getBoard("peak"), []);
    assert.deepEqual(store.getBoard("settled"), []);
});

test("破阵榜保存个人最高连胜，较低成绩不会覆盖纪录但会同步新名字", function () {
    let clock = 1000;
    const storage = Leaderboard.createMemoryStorage();
    const store = Leaderboard.createLocalStore(storage, {
        now: function () { clock += 10; return clock; },
        createId: fixedId("player-a")
    });

    store.setProfileName("  阿星  同学 ");
    const first = store.recordPeak({ playerId: "player-a", score: 3 });

    assert.equal(first.boardId, "peak");
    assert.equal(first.improved, true);
    assert.equal(first.rank, 1);
    assert.deepEqual(first.entry, {
        playerId: "player-a", name: "阿星 同学", score: 3, achievedAt: 1010
    });

    const lower = store.recordPeak({ playerId: "player-a", name: "阿星", score: 2 });

    assert.equal(lower.improved, false);
    assert.equal(lower.rank, 1);
    assert.equal(lower.entry.score, 3);
    assert.equal(lower.entry.achievedAt, 1010, "较低分不应刷新达成时间");
    assert.equal(lower.entry.name, "阿星");

    const equal = store.recordPeak({ playerId: "player-a", name: "阿星同学", score: 3 });

    assert.equal(equal.improved, false, "相同分数不算新纪录");
    assert.equal(equal.entry.name, "阿星同学");

    const higher = store.recordPeak({ playerId: "player-a", score: 5 });

    assert.equal(higher.improved, true);
    assert.equal(higher.entry.score, 5);
    assert.equal(higher.entry.achievedAt, 1020, "只有真正刷新纪录时才读取新的达成时间");
    assert.equal(store.getBoard("peak").length, 1, "同一位玩家只能占一条纪录");
    assert.deepEqual(store.getBoard("settled"), [], "破阵榜成绩绝不能写进知止榜");
});

test("知止榜只接受主动结算成绩，两榜互不影响", function () {
    const store = Leaderboard.createLocalStore(Leaderboard.createMemoryStorage(), {
        now: function () { return 500; },
        createId: fixedId("player-a")
    });

    store.recordPeak({ playerId: "player-a", name: "阿星", score: 4 });
    store.recordSettled({ playerId: "player-a", name: "阿星", score: 2 });

    assert.equal(store.getPlayerEntry("peak", "player-a").score, 4);
    assert.equal(store.getPlayerEntry("settled", "player-a").score, 2);
    assert.equal(store.getPlayerEntry("peak", "nobody"), null);
    assert.equal(store.recordSettled({ playerId: "player-a", score: 1 }).improved, false);
    assert.equal(store.getPlayerEntry("settled", "player-a").score, 2);
    assert.equal(store.recordSettled({ playerId: "player-a", score: 3 }).improved, true);
    assert.equal(store.getPlayerEntry("peak", "player-a").score, 4);
});

test("排行榜按分数降序排序，同分先达成者在前", function () {
    let clock = 2000;
    const store = Leaderboard.createLocalStore(Leaderboard.createMemoryStorage(), {
        now: function () { clock += 10; return clock; },
        createId: fixedId("player-local")
    });

    store.recordSettled({ playerId: "p-b", name: "第二个", score: 3 });
    store.recordSettled({ playerId: "p-d", name: "后来者", score: 3 });
    store.recordSettled({ playerId: "p-c", name: "最高者", score: 7 });
    store.recordSettled({ playerId: "p-a", name: "低分", score: 1 });
    const board = store.getBoard("settled");

    assert.deepEqual(board.map(function (entry) { return entry.playerId; }), ["p-c", "p-b", "p-d", "p-a"]);
    assert.deepEqual(board.map(function (entry) { return entry.score; }), [7, 3, 3, 1]);
    assert.equal(store.recordSettled({ playerId: "p-a", score: 4 }).rank, 2);
    assert.equal(store.recordSettled({ playerId: "p-d", score: 9 }).rank, 1);

    // 改动返回的副本不能污染内部状态。
    board[0].score = 999;
    assert.equal(store.getBoard("settled")[0].score, 9);
});

test("本地榜持久化到存储，重新打开后身份、双榜纪录和名字都在", function () {
    const storage = Leaderboard.createMemoryStorage();
    const first = Leaderboard.createLocalStore(storage, {
        now: function () { return 600; },
        createId: fixedId("player-a")
    });

    first.setProfileName("阿星");
    first.recordPeak({ playerId: "player-a", score: 6 });
    first.recordSettled({ playerId: "player-a", score: 2 });
    first.recordPeak({ playerId: "player-b", name: "过客", score: 8 });

    assert.equal(typeof storage.getItem(Leaderboard.STORAGE_KEY), "string");

    const reopened = Leaderboard.createLocalStore(storage, { createId: fixedId("should-not-be-used") });

    assert.deepEqual(reopened.getProfile(), { id: "player-a", name: "阿星" });
    assert.deepEqual(reopened.getBoard("peak").map(function (entry) {
        return [entry.playerId, entry.name, entry.score];
    }), [
        ["player-b", "过客", 8],
        ["player-a", "阿星", 6]
    ]);
    assert.deepEqual(reopened.getBoard("settled").map(function (entry) {
        return [entry.playerId, entry.name, entry.score];
    }), [["player-a", "阿星", 2]]);

    const renamed = reopened.setProfileName("  新 名字  ");

    assert.deepEqual(renamed, { id: "player-a", name: "新 名字" });
    assert.equal(reopened.getPlayerEntry("peak", "player-a").name, "新 名字");
    assert.equal(reopened.getPlayerEntry("settled", "player-a").name, "新 名字");
    assert.equal(reopened.getPlayerEntry("peak", "player-b").name, "过客", "不能改到别人的名字");
    assert.equal(Leaderboard.createLocalStore(storage).getProfile().name, "新 名字", "改名也应持久化");
});

test("名字标准化会去空白、截到十二个字符，空名回退默认名", function () {
    assert.equal(Leaderboard.normalizeName("  A   B\tC  "), "A B C");
    assert.equal(Leaderboard.normalizeName(""), "无名赌徒");
    assert.equal(Leaderboard.normalizeName(" \n\t "), "无名赌徒");
    assert.equal(Leaderboard.normalizeName(null), "无名赌徒");
    assert.equal(Leaderboard.normalizeName(undefined), "无名赌徒");
    assert.equal(Leaderboard.normalizeName("一二三四五六七八九十十一十二十三"), "一二三四五六七八九十十一");
    assert.equal(Array.from(Leaderboard.normalizeName("😀😀😀😀😀😀😀😀😀😀😀😀😀😀")).length, 12);

    const store = Leaderboard.createLocalStore(Leaderboard.createMemoryStorage(), { createId: fixedId("p") });
    assert.equal(store.setProfileName("").name, "无名赌徒");
    assert.deepEqual(store.getProfile(), { id: "p", name: "无名赌徒" });
});

test("榜单输入校验：拒绝空标识、非正整数的成绩和未知榜单", function () {
    const store = Leaderboard.createLocalStore(Leaderboard.createMemoryStorage(), { createId: fixedId("p") });

    for (const score of [0, -3, 1.5, NaN, Infinity, "3", null, undefined]) {
        assert.throws(function () {
            store.recordPeak({ playerId: "p", score: score });
        }, /榜单连胜数必须是正整数/);
        assert.throws(function () {
            store.recordSettled({ playerId: "p", score: score });
        }, /榜单连胜数必须是正整数/);
    }
    assert.throws(function () { store.recordPeak(null); }, /榜单成绩必须是对象/);
    assert.throws(function () { store.recordPeak({ score: 2 }); }, /榜单成绩缺少玩家标识/);
    assert.throws(function () { store.recordPeak({ playerId: "", score: 2 }); }, /榜单成绩缺少玩家标识/);
    assert.throws(function () { store.getBoard("nope"); }, /未知的排行榜：nope/);
    assert.throws(function () { store.getPlayerEntry("nope", "p"); }, /未知的排行榜：nope/);
});

test("损坏的本地数据会安全回退；禁用或异常的存储不会让游戏中断", function () {
    const broken = Leaderboard.createMemoryStorage();
    broken.setItem(Leaderboard.STORAGE_KEY, "{not json");

    const fromBroken = Leaderboard.createLocalStore(broken, {
        now: function () { return 700; },
        createId: fixedId("recovered")
    });

    assert.deepEqual(fromBroken.getProfile(), { id: "recovered", name: "无名赌徒" });
    assert.deepEqual(fromBroken.getBoard("peak"), []);
    assert.equal(fromBroken.recordPeak({ playerId: "recovered", score: 2 }).improved, true);
    assert.equal(fromBroken.getBoard("peak")[0].score, 2, "回退后本次会话仍应能记录");

    const throwing = {
        getItem: function () { throw new Error("blocked"); },
        setItem: function () { throw new Error("blocked"); }
    };
    const fromThrowing = Leaderboard.createLocalStore(throwing, {
        now: function () { return 800; },
        createId: fixedId("memory-only")
    });

    assert.deepEqual(fromThrowing.getProfile(), { id: "memory-only", name: "无名赌徒" });
    assert.equal(fromThrowing.recordSettled({ playerId: "memory-only", score: 5 }).rank, 1);
    assert.equal(fromThrowing.getPlayerEntry("settled", "memory-only").score, 5);
    assert.equal(fromThrowing.getBoard("settled").length, 1);
});

test("Bilibili 适配器默认明确返回未配置，不会假装已同步", async function () {
    const adapter = Leaderboard.createBilibiliAdapter();

    assert.equal(adapter.id, "bilibili");
    assert.equal(adapter.label, "Bilibili 全网榜");
    assert.equal(adapter.ready, false);
    assert.deepEqual(adapter.boardIds, ["peak", "settled"]);
    assert.equal(Object.isFrozen(adapter), true);
    assert.equal(Object.isFrozen(adapter.boardIds), true);

    for (const boardId of ["peak", "settled"]) {
        const result = await adapter.fetchBoard(boardId);

        assert.equal(result.ok, false);
        assert.equal(result.code, "BILIBILI_API_NOT_CONFIGURED");
        assert.match(result.message, /待授权接入/);
    }
    const submitted = await adapter.submitScore("peak", { playerId: "p", name: "阿星", score: 3 });
    assert.equal(submitted.ok, false);
    assert.equal(submitted.code, "BILIBILI_API_NOT_CONFIGURED");
    assert.throws(function () { adapter.fetchBoard("nope"); }, /未知的排行榜：nope/);
    assert.throws(function () { adapter.submitScore("peak", null); }, /包含整数 score 的对象/);
    assert.throws(function () { adapter.submitScore("peak", { score: 1.5 }); }, /包含整数 score 的对象/);
});

test("Bilibili 适配器可以注入 transport，请求结构清晰且异常会传给调用方", async function () {
    const calls = [];
    let clock = 0;
    const adapter = Leaderboard.createBilibiliAdapter({
        transport: function (request) {
            calls.push(request);
            clock += 1;
            if (request.action === "fetchBoard") {
                return Promise.resolve({ ok: true, entries: [{ playerId: "remote", name: "远方", score: 9 }] });
            }
            return Promise.reject(new Error("network down"));
        }
    });

    assert.equal(adapter.ready, true);
    const board = await adapter.fetchBoard("settled", { limit: 20 });
    assert.equal(board.ok, true);
    assert.equal(board.entries[0].score, 9);
    assert.deepEqual(calls[0], { action: "fetchBoard", boardId: "settled", limit: 20 });

    await adapter.fetchBoard("peak");
    assert.deepEqual(calls[1], { action: "fetchBoard", boardId: "peak", limit: 50 });

    const payload = { playerId: "p", name: "阿星", score: 5, achievedAt: 1234 };
    const pending = adapter.submitScore("peak", payload);
    payload.score = 999;

    await assert.rejects(pending, /network down/);
    assert.deepEqual(calls[2], {
        action: "submitScore",
        boardId: "peak",
        entry: { playerId: "p", name: "阿星", score: 5, achievedAt: 1234 }
    });

    const syncThrow = Leaderboard.createBilibiliAdapter({
        transport: function () { throw new Error("sync failure"); }
    });
    await assert.rejects(syncThrow.fetchBoard("peak"), /sync failure/);
});
