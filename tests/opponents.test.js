"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const Opponents = require("../js/opponents.js");
const AI = require("../js/ai.js");

test("五位命名对手按弱到强登场，各有独立模型、称号和难度", function () {
    const roster = Opponents.ROSTER;

    assert.deepEqual(
        roster.map(function (item) { return item.model; }),
        ["rookie", "accountant", "trickster", "king", "fallen"]
    );
    assert.equal(new Set(roster.map(function (item) { return item.id; })).size, roster.length);
    assert.equal(new Set(roster.map(function (item) { return item.name; })).size, roster.length);
    assert.equal(Opponents.MAX_DIFFICULTY, 4);

    for (const item of roster) {
        assert.ok(item.name.length > 0);
        assert.ok(item.shortName.length > 0 && item.shortName.length < item.name.length);
        assert.ok(item.style.length > 0 && item.tagline.length > 0);
        assert.ok(item.difficulty >= 1 && item.difficulty <= Opponents.MAX_DIFFICULTY);
        assert.ok(Object.prototype.hasOwnProperty.call(AI.PROFILES, item.model));
    }

    assert.equal(roster[0].model, "rookie");
    assert.equal(roster[0].difficulty, 1);
    assert.equal(roster[3].id, "king");
    assert.equal(roster[3].difficulty, 4);
    assert.equal(roster[4].model, "fallen");
});

test("名册循环：赌王之后是灰原，然后进入下一巡的阿柴", function () {
    assert.equal(Opponents.getOpponentAt(0).id, "rookie");
    assert.equal(Opponents.getOpponentAt(4).id, "fallen");
    assert.equal(Opponents.getOpponentAt(5).id, "rookie", "第六位应回到第一巡的阿柴");
    assert.equal(Opponents.getOpponentAt(12).id, "trickster");
    assert.equal(Opponents.getNextOpponent(0).id, "accountant");
    assert.equal(Opponents.getNextOpponent(3).id, "fallen");
    assert.equal(Opponents.getNextOpponent(4).id, "rookie");
});

test("赛程信息给出当前巡数、位置和对应模型", function () {
    assert.deepEqual(
        {
            cycle: Opponents.getScheduleInfo(0).cycle,
            position: Opponents.getScheduleInfo(0).position,
            total: Opponents.getScheduleInfo(0).total,
            id: Opponents.getScheduleInfo(0).opponent.id
        },
        { cycle: 1, position: 1, total: 5, id: "rookie" }
    );
    assert.equal(Opponents.getScheduleInfo(4).cycle, 1);
    assert.equal(Opponents.getScheduleInfo(4).position, 5);
    assert.equal(Opponents.getScheduleInfo(5).cycle, 2);
    assert.equal(Opponents.getScheduleInfo(5).position, 1);
    assert.equal(Opponents.getScheduleInfo(5).opponent.id, "rookie");
    assert.equal(Opponents.getScheduleInfo(7).cycle, 2);
    assert.equal(Opponents.getScheduleInfo(7).opponent.id, "trickster");
});

test("非法对手序号会报错而不是悄悄取模", function () {
    for (const value of [-1, 1.5, "2", null, undefined]) {
        assert.throws(function () { Opponents.getOpponentAt(value); }, /对手序号必须是非负整数/);
        assert.throws(function () { Opponents.getNextOpponent(value); }, /对手序号必须是非负整数/);
        assert.throws(function () { Opponents.getScheduleInfo(value); }, /对手序号必须是非负整数/);
    }
});
