// ==========================================
// ONE POKER - 双排行榜与榜单服务接口
// 本地榜默认落在 localStorage；Bilibili 全网榜只预留适配器，不发任何网络请求。
// ==========================================

(function (root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.OnePokerLeaderboard = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    const STORAGE_KEY = "onePoker.leaderboards.v1";
    const SCHEMA_VERSION = 1;
    const DEFAULT_NAME = "无名赌徒";
    const MAX_NAME_LENGTH = 12;

    const BOARDS = Object.freeze({
        peak: Object.freeze({
            id: "peak",
            name: "破阵榜",
            subtitle: "最高连胜",
            description: "记录达到过的最高连胜。失败会清零当前连胜，但不会抹去已经留下的峰值。"
        }),
        settled: Object.freeze({
            id: "settled",
            name: "知止榜",
            subtitle: "主动结算",
            description: "只记录赢后主动选择见好就收的连胜数；惜败不计入此榜。"
        })
    });

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function normalizeName(value) {
        const normalized = String(value === undefined || value === null ? "" : value)
            .replace(/\s+/gu, " ")
            .trim();
        const characters = Array.from(normalized);

        if (characters.length === 0) {
            return DEFAULT_NAME;
        }

        return characters.slice(0, MAX_NAME_LENGTH).join("");
    }

    function createMemoryStorage() {
        const values = new Map();

        return {
            getItem: function (key) {
                return values.has(key) ? values.get(key) : null;
            },
            setItem: function (key, value) {
                values.set(key, String(value));
            },
            removeItem: function (key) {
                values.delete(key);
            }
        };
    }

    function getBoardDefinition(boardId) {
        if (!Object.prototype.hasOwnProperty.call(BOARDS, boardId)) {
            throw new RangeError("未知的排行榜：" + boardId);
        }

        return BOARDS[boardId];
    }

    function sortEntries(entries) {
        return entries.slice().sort(function (left, right) {
            if (right.score !== left.score) {
                return right.score - left.score;
            }

            if (left.achievedAt !== right.achievedAt) {
                return left.achievedAt - right.achievedAt;
            }

            return left.playerId.localeCompare(right.playerId);
        });
    }

    function makeDefaultId(now) {
        return "local-" + now.toString(36) + "-" +
            Math.random().toString(36).slice(2, 10);
    }

    function createLocalStore(storage, options) {
        const settings = options || {};
        const now = typeof settings.now === "function" ? settings.now : function () {
            return Date.now();
        };
        const createId = typeof settings.createId === "function"
            ? settings.createId
            : function () { return makeDefaultId(now()); };
        const fallbackStorage = createMemoryStorage();
        let backend = storage &&
            typeof storage.getItem === "function" &&
            typeof storage.setItem === "function"
            ? storage
            : fallbackStorage;

        function freshState() {
            return {
                version: SCHEMA_VERSION,
                profile: {
                    id: createId(),
                    name: DEFAULT_NAME
                },
                boards: {
                    peak: [],
                    settled: []
                }
            };
        }

        function normalizeEntry(raw) {
            if (!raw || typeof raw !== "object") {
                return null;
            }

            if (typeof raw.playerId !== "string" || raw.playerId.length === 0) {
                return null;
            }

            if (!Number.isInteger(raw.score) || raw.score < 1) {
                return null;
            }

            const achievedAt = Number.isFinite(raw.achievedAt) && raw.achievedAt >= 0
                ? raw.achievedAt
                : now();

            return {
                playerId: raw.playerId.slice(0, 80),
                name: normalizeName(raw.name),
                score: raw.score,
                achievedAt: achievedAt
            };
        }

        function normalizeBoard(rawEntries) {
            const byPlayer = new Map();

            if (!Array.isArray(rawEntries)) {
                return [];
            }

            for (const raw of rawEntries) {
                const entry = normalizeEntry(raw);

                if (!entry) {
                    continue;
                }

                const existing = byPlayer.get(entry.playerId);

                if (
                    !existing ||
                    entry.score > existing.score ||
                    (entry.score === existing.score && entry.achievedAt < existing.achievedAt)
                ) {
                    byPlayer.set(entry.playerId, entry);
                }
            }

            return sortEntries(Array.from(byPlayer.values()));
        }

        function normalizeLoaded(raw) {
            const state = freshState();

            if (!raw || typeof raw !== "object") {
                return state;
            }

            if (raw.profile && typeof raw.profile === "object") {
                if (typeof raw.profile.id === "string" && raw.profile.id.length > 0) {
                    state.profile.id = raw.profile.id.slice(0, 80);
                }

                state.profile.name = normalizeName(raw.profile.name);
            }

            const boards = raw.boards && typeof raw.boards === "object" ? raw.boards : {};
            state.boards.peak = normalizeBoard(boards.peak);
            state.boards.settled = normalizeBoard(boards.settled);
            return state;
        }

        function load() {
            let rawText = null;

            try {
                rawText = backend.getItem(STORAGE_KEY);
            } catch (error) {
                backend = fallbackStorage;
                return freshState();
            }

            if (rawText === null || rawText === undefined) {
                return freshState();
            }

            try {
                return normalizeLoaded(JSON.parse(rawText));
            } catch (error) {
                return freshState();
            }
        }

        let state = load();

        function persist() {
            try {
                backend.setItem(STORAGE_KEY, JSON.stringify(state));
            } catch (error) {
                // 隐私模式、磁盘已满或被禁用时，本次会话仍可用内存继续。
                if (backend !== fallbackStorage) {
                    backend = fallbackStorage;
                    try {
                        backend.setItem(STORAGE_KEY, JSON.stringify(state));
                    } catch (ignored) {
                        // 内存存储不应失败；即使失败也不影响当前页面状态。
                    }
                }
            }
        }

        function record(boardId, payload) {
            getBoardDefinition(boardId);

            if (!payload || typeof payload !== "object") {
                throw new TypeError("榜单成绩必须是对象");
            }

            if (typeof payload.playerId !== "string" || payload.playerId.length === 0) {
                throw new TypeError("榜单成绩缺少玩家标识");
            }

            if (!Number.isInteger(payload.score) || payload.score < 1) {
                throw new RangeError("榜单连胜数必须是正整数");
            }

            const entries = state.boards[boardId];
            const index = entries.findIndex(function (entry) {
                return entry.playerId === payload.playerId;
            });
            const name = normalizeName(
                payload.name === undefined ? state.profile.name : payload.name
            );
            let entry;
            let improved = false;

            if (index === -1) {
                entry = {
                    playerId: payload.playerId.slice(0, 80),
                    name: name,
                    score: payload.score,
                    achievedAt: now()
                };
                entries.push(entry);
                improved = true;
            } else {
                const existing = entries[index];

                if (payload.score > existing.score) {
                    entry = {
                        playerId: existing.playerId,
                        name: name,
                        score: payload.score,
                        achievedAt: now()
                    };
                    entries[index] = entry;
                    improved = true;
                } else {
                    entry = existing;

                    if (existing.name !== name) {
                        existing.name = name;
                    }
                }
            }

            state.boards[boardId] = sortEntries(entries);
            persist();
            const rank = state.boards[boardId].findIndex(function (item) {
                return item.playerId === entry.playerId;
            }) + 1;

            return {
                boardId: boardId,
                entry: clone(entry),
                rank: rank,
                improved: improved
            };
        }

        return {
            kind: "local",
            storageKey: STORAGE_KEY,
            getBoard: function (boardId) {
                getBoardDefinition(boardId);
                return clone(sortEntries(state.boards[boardId]));
            },
            getPlayerEntry: function (boardId, playerId) {
                getBoardDefinition(boardId);
                const entry = state.boards[boardId].find(function (item) {
                    return item.playerId === playerId;
                });
                return entry ? clone(entry) : null;
            },
            getProfile: function () {
                return clone(state.profile);
            },
            setProfileName: function (name) {
                const normalized = normalizeName(name);
                state.profile.name = normalized;

                for (const boardId of Object.keys(state.boards)) {
                    for (const entry of state.boards[boardId]) {
                        if (entry.playerId === state.profile.id) {
                            entry.name = normalized;
                        }
                    }
                }

                persist();
                return clone(state.profile);
            },
            recordPeak: function (payload) {
                return record("peak", payload);
            },
            recordSettled: function (payload) {
                return record("settled", payload);
            }
        };
    }

    // Bilibili 全网榜接口占位。
    // 权限与具体接口确定后，只需要注入 transport(request)：
    //   request  = { action: "fetchBoard", boardId, limit }
    //            | { action: "submitScore", boardId, entry: { playerId, name, score, achievedAt } }
    //   response = Promise<{ ok, entries?, entry?, code?, message? }>
    // 真正的签名、鉴权、服务端提交与反作弊都封装在 transport 内；
    // 当前版本没有 transport 时只返回待配置结果，绝不假装已同步到全网。
    function createBilibiliAdapter(options) {
        const settings = options || {};
        const transport = typeof settings.transport === "function"
            ? settings.transport
            : null;
        const notConfigured = {
            ok: false,
            code: "BILIBILI_API_NOT_CONFIGURED",
            message: "Bilibili 全网榜待授权接入，当前仅有本地榜。"
        };

        function call(request) {
            if (!transport) {
                return Promise.resolve(Object.assign({}, notConfigured));
            }

            try {
                return Promise.resolve(transport(request));
            } catch (error) {
                return Promise.reject(error);
            }
        }

        return Object.freeze({
            id: "bilibili",
            label: "Bilibili 全网榜",
            ready: Boolean(transport),
            boardIds: Object.freeze(["peak", "settled"]),
            fetchBoard: function (boardId, query) {
                getBoardDefinition(boardId);
                return call({
                    action: "fetchBoard",
                    boardId: boardId,
                    limit: query && Number.isInteger(query.limit) ? query.limit : 50
                });
            },
            submitScore: function (boardId, entry) {
                getBoardDefinition(boardId);

                if (!entry || typeof entry !== "object" || !Number.isInteger(entry.score)) {
                    throw new TypeError("Bilibili 全网榜成绩必须是包含整数 score 的对象");
                }

                return call({
                    action: "submitScore",
                    boardId: boardId,
                    entry: clone(entry)
                });
            }
        });
    }

    return {
        STORAGE_KEY: STORAGE_KEY,
        DEFAULT_NAME: DEFAULT_NAME,
        MAX_NAME_LENGTH: MAX_NAME_LENGTH,
        BOARDS: BOARDS,
        createMemoryStorage: createMemoryStorage,
        createLocalStore: createLocalStore,
        createBilibiliAdapter: createBilibiliAdapter,
        normalizeName: normalizeName
    };
});
