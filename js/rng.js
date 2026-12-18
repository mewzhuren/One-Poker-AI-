// ==========================================
// 可注入、可复现的伪随机数
// ==========================================

(function (root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.OnePokerRng = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    // mulberry32：状态小、速度快，足够用于洗牌和 AI 的随机决策。
    function createRng(seed) {
        let state = Number(seed) >>> 0;

        return function nextRandom() {
            state = (state + 0x6D2B79F5) | 0;

            let value = Math.imul(state ^ (state >>> 15), 1 | state);

            value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;

            return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
        };
    }

    function randomSeed() {
        if (
            typeof globalThis.crypto === "object" &&
            globalThis.crypto !== null &&
            typeof globalThis.crypto.getRandomValues === "function"
        ) {
            const values = new Uint32Array(1);
            globalThis.crypto.getRandomValues(values);
            return values[0] >>> 0;
        }

        return (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0;
    }

    return {
        createRng: createRng,
        randomSeed: randomSeed
    };
});
