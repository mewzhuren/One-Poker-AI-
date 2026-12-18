// ==========================================
// ONE POKER - 对手名册与循环赛程
// 名字、称号和强度只影响赛程与展示；真正的出牌策略在 ai.js。
// ==========================================

(function (root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.OnePokerOpponents = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    // 顺序就是连胜赛程：打完赌王后，先遇到状态回落的灰原，再进入下一巡。
    const ROSTER = Object.freeze([
        Object.freeze({
            id: "rookie",
            name: "见习赌徒·阿柴",
            shortName: "阿柴",
            model: "rookie",
            difficulty: 1,
            style: "直觉派",
            tagline: "刚上牌桌，全凭直觉出牌。"
        }),
        Object.freeze({
            id: "accountant",
            name: "账房先生·老秦",
            shortName: "老秦",
            model: "accountant",
            difficulty: 2,
            style: "精算派",
            tagline: "先算赔率，再决定跟不跟。"
        }),
        Object.freeze({
            id: "trickster",
            name: "千面赌徒·白狐",
            shortName: "白狐",
            model: "trickster",
            difficulty: 3,
            style: "诈唬派",
            tagline: "会看你的习惯，也会虚张声势。"
        }),
        Object.freeze({
            id: "king",
            name: "地下赌王·黑曜",
            shortName: "黑曜",
            model: "king",
            difficulty: 4,
            style: "读心派",
            tagline: "读牌、读人、读局势；本桌最强。"
        }),
        Object.freeze({
            id: "fallen",
            name: "落魄赌徒·灰原",
            shortName: "灰原",
            model: "fallen",
            difficulty: 2,
            style: "迟滞派",
            tagline: "赌王之后的喘息局：还有旧本事，但已不在巅峰。"
        })
    ]);

    const MAX_DIFFICULTY = 4;

    function assertIndex(index) {
        if (!Number.isInteger(index) || index < 0) {
            throw new RangeError("对手序号必须是非负整数");
        }
    }

    function getOpponentAt(index) {
        assertIndex(index);
        return ROSTER[index % ROSTER.length];
    }

    function getNextOpponent(index) {
        assertIndex(index);
        return getOpponentAt(index + 1);
    }

    function getScheduleInfo(index) {
        assertIndex(index);
        return {
            cycle: Math.floor(index / ROSTER.length) + 1,
            position: (index % ROSTER.length) + 1,
            total: ROSTER.length,
            opponent: getOpponentAt(index)
        };
    }

    return {
        ROSTER: ROSTER,
        MAX_DIFFICULTY: MAX_DIFFICULTY,
        getOpponentAt: getOpponentAt,
        getNextOpponent: getNextOpponent,
        getScheduleInfo: getScheduleInfo
    };
});
