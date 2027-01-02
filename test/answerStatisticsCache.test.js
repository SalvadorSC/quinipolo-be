const test = require("node:test");
const assert = require("node:assert/strict");

const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";
const QUINIPOLO_ID = "11111111-1111-4111-8111-111111111111";
const LEAGUE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const calls = [];
const computeCalls = [];
const logged = [];

function freshScenario() {
  return {
    endDate: PAST,
    cached: null,
    readError: null,
    writeError: null,
    readThrows: false,
    writeThrows: false,
    computeThrows: false,
    answersMissing: false,
    userAnswers: [{ matchNumber: 1, chosenWinner: "CN Barcelona" }],
    computed: {
      computed_at: "2026-12-16T12:00:00.000Z",
      total_responses: 5,
      matches: [
        {
          matchNumber: 1,
          homeTeam: "CN Barcelona",
          awayTeam: "CN Sabadell",
        },
      ],
    },
  };
}

let scenario = freshScenario();

function run(state, mode) {
  const snapshot = {
    table: state.table,
    op: state.op || "select",
    filters: state.filters.map((filter) => filter.slice()),
    payload: state.payload,
    mode,
  };
  calls.push(snapshot);

  if (state.table === "answer_statistics" && state.op === "select" && scenario.readThrows) {
    return Promise.reject(new Error("read failed"));
  }
  if (state.table === "answer_statistics" && state.op === "insert" && scenario.writeThrows) {
    return Promise.reject(new Error("write failed"));
  }

  return respond(snapshot);
}

function chain(state) {
  const builder = new Proxy(function query() {}, {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve, reject) =>
          Promise.resolve(run(state, "list")).then(resolve, reject);
      }
      if (prop === "single" || prop === "maybeSingle") {
        return () => Promise.resolve(run(state, prop));
      }
      return (...args) => {
        if (prop === "insert" || prop === "update") {
          state.op = prop;
          state.payload = args[0];
        } else if (prop === "select") {
          if (state.op !== "insert" && state.op !== "update") {
            state.op = "select";
          }
        } else if (prop === "eq") {
          state.filters.push([args[0], args[1]]);
        }
        return builder;
      };
    },
  });
  return builder;
}

const supabase = {
  from(table) {
    return chain({ table, op: null, filters: [], payload: null });
  },
};

function respond(call) {
  if (call.table === "quinipolos" && call.op === "select" && call.mode === "single") {
    return {
      data: {
        id: QUINIPOLO_ID,
        league_id: LEAGUE_ID,
        quinipolo: [
          {
            gameType: "waterpolo",
            homeTeam: "CN Barcelona",
            awayTeam: "CN Sabadell",
            isGame15: true,
          },
        ],
        end_date: scenario.endDate,
        has_been_corrected: true,
        creation_date: "2026-01-01T00:00:00.000Z",
        is_deleted: false,
        participants_who_answered: [USER_ID],
        correct_answers: [{ matchNumber: 1, chosenWinner: "CN Barcelona" }],
        leagues: { league_name: "Liga" },
      },
      error: null,
    };
  }

  if (call.table === "quinipolos" && call.op === "select") {
    return { data: [{ id: QUINIPOLO_ID }], error: null };
  }

  if (call.table === "leagues") {
    return {
      data: {
        id: LEAGUE_ID,
        is_private: false,
        created_by: USER_ID,
        status: "active",
      },
      error: null,
    };
  }

  if (call.table === "answers") {
    if (scenario.answersMissing) {
      return {
        data: null,
        error: { code: "PGRST116", message: "not found" },
      };
    }
    return { data: { answers: scenario.userAnswers }, error: null };
  }

  if (call.table === "answer_statistics" && call.op === "select") {
    if (scenario.readError) {
      return { data: null, error: scenario.readError };
    }
    if (!scenario.cached) return { data: null, error: null };
    return {
      data: {
        id: "stat-row",
        quinipolo_id: QUINIPOLO_ID,
        statistics: scenario.cached,
        computed_at: scenario.cached.computed_at,
        total_responses: scenario.cached.total_responses,
      },
      error: null,
    };
  }

  if (call.table === "answer_statistics" && call.op === "insert") {
    return { data: null, error: scenario.writeError };
  }

  return { data: null, error: null };
}

function stub(relativePath, exports) {
  const id = require.resolve(relativePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub("../services/supabaseClient", { supabase });
stub("../services/stats/computeAnswerStatistics", {
  computeAnswerStatistics: async (quinipoloId) => {
    computeCalls.push(quinipoloId);
    if (scenario.computeThrows) {
      throw new Error("compute blew up");
    }
    return scenario.computed;
  },
});

const {
  getQuinipoloAnswersAndCorrections,
  getQuinipoloCorrectedById,
} = require("../controllers/QuinipolosController");

function callsTo(table, op) {
  return calls.filter((call) => call.table === table && call.op === op);
}

function logMessages() {
  return logged.map((args) => args[0]);
}

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function answersRequest() {
  return { params: { id: QUINIPOLO_ID }, user: { id: USER_ID } };
}

function correctionRequest() {
  return { params: { id: QUINIPOLO_ID } };
}

const originalError = console.error;

test.before(() => {
  console.error = (...args) => {
    logged.push(args);
  };
});

test.after(() => {
  console.error = originalError;
});

test.beforeEach(() => {
  calls.length = 0;
  computeCalls.length = 0;
  logged.length = 0;
  scenario = freshScenario();
});

test("answers-see returns cached statistics without recomputing", async () => {
  scenario.cached = {
    computed_at: "2026-12-01T00:00:00.000Z",
    total_responses: 4,
    matches: [{ matchNumber: 1, homeTeam: "CN Barcelona" }],
  };
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.answers, scenario.userAnswers);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.cached);
  assert.equal(res.body.quinipolo.answer_statistics.quinipolo_id, undefined);
  assert.equal(res.body.quinipolo.league_name, "Liga");
  assert.equal(res.body.quinipolo._id, QUINIPOLO_ID);
  assert.deepEqual(computeCalls, []);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.equal(callsTo("quinipolos", "update").length, 0);
  const reads = callsTo("answer_statistics", "select");
  assert.equal(reads.length, 1);
  assert.equal(reads[0].mode, "maybeSingle");
  assert.deepEqual(reads[0].filters, [["quinipolo_id", QUINIPOLO_ID]]);
  assert.deepEqual(logMessages(), []);
});

test("answers-see computes and inserts statistics when the cache is empty", async () => {
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.deepEqual(computeCalls, [QUINIPOLO_ID]);
  const inserts = callsTo("answer_statistics", "insert");
  assert.equal(inserts.length, 1);
  assert.deepEqual(inserts[0].payload, {
    quinipolo_id: QUINIPOLO_ID,
    statistics: scenario.computed,
    computed_at: scenario.computed.computed_at,
    total_responses: scenario.computed.total_responses,
  });
  assert.equal(callsTo("quinipolos", "update").length, 0);
  assert.deepEqual(logMessages(), []);
});

test("answers-see still attaches statistics when the player has no answer row", async () => {
  scenario.answersMissing = true;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.answers, []);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.equal(callsTo("answer_statistics", "insert").length, 1);
});

test("answers-see skips statistics before the deadline", async () => {
  scenario.endDate = FUTURE;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal("answer_statistics" in res.body.quinipolo, false);
  assert.equal(callsTo("answer_statistics", "select").length, 0);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.deepEqual(computeCalls, []);
  assert.equal(callsTo("quinipolos", "update").length, 0);
});

test("answers-see logs a read error, does not insert, and still returns statistics", async () => {
  scenario.readError = { code: "XX000", message: "connection failed" };
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.deepEqual(computeCalls, [QUINIPOLO_ID]);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.deepEqual(logMessages(), ["Error reading answer statistics:"]);
});

test("answers-see logs a thrown read and does not insert", async () => {
  scenario.readThrows = true;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.deepEqual(logMessages(), ["Error reading answer statistics:"]);
});

test("answers-see logs an insert error and still returns statistics", async () => {
  scenario.writeError = { code: "23505", message: "duplicate key value" };
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.equal(callsTo("answer_statistics", "insert").length, 1);
  assert.equal(callsTo("quinipolos", "update").length, 0);
  assert.deepEqual(logMessages(), ["Error storing answer statistics:"]);
});

test("answers-see logs a thrown insert and still returns statistics", async () => {
  scenario.writeThrows = true;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.quinipolo.answer_statistics, scenario.computed);
  assert.deepEqual(logMessages(), ["Error storing answer statistics:"]);
});

test("answers-see omits statistics when there are no answers to aggregate", async () => {
  scenario.computed = null;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal("answer_statistics" in res.body.quinipolo, false);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.deepEqual(logMessages(), []);
});

test("answers-see logs a compute failure and still responds", async () => {
  scenario.computeThrows = true;
  const res = mockRes();

  await getQuinipoloAnswersAndCorrections(answersRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal("answer_statistics" in res.body.quinipolo, false);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.deepEqual(logMessages(), ["Error computing answer statistics:"]);
});

test("correction-see returns cached statistics and does not recompute", async () => {
  scenario.cached = {
    computed_at: "2026-12-01T00:00:00.000Z",
    total_responses: 4,
    matches: [{ matchNumber: 1 }],
  };
  const res = mockRes();

  await getQuinipoloCorrectedById(correctionRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.answer_statistics, scenario.cached);
  assert.equal(res.body.matchday, "J1");
  assert.equal(res.body.league_name, "Liga");
  assert.equal(res.body._id, QUINIPOLO_ID);
  assert.deepEqual(computeCalls, []);
  assert.equal(callsTo("answer_statistics", "insert").length, 0);
  assert.equal(callsTo("quinipolos", "update").length, 0);
  assert.deepEqual(logMessages(), []);
});

test("correction-see inserts statistics into answer_statistics when missing", async () => {
  const res = mockRes();

  await getQuinipoloCorrectedById(correctionRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.answer_statistics, scenario.computed);
  assert.equal(res.body.matchday, "J1");
  assert.deepEqual(computeCalls, [QUINIPOLO_ID]);
  const inserts = callsTo("answer_statistics", "insert");
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].payload.quinipolo_id, QUINIPOLO_ID);
  assert.equal(inserts[0].payload.total_responses, 5);
  assert.equal(callsTo("quinipolos", "update").length, 0);
  assert.deepEqual(logMessages(), []);
});

test("correction-see skips statistics before the deadline", async () => {
  scenario.endDate = FUTURE;
  const res = mockRes();

  await getQuinipoloCorrectedById(correctionRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.equal("answer_statistics" in res.body, false);
  assert.equal(callsTo("answer_statistics", "select").length, 0);
  assert.deepEqual(computeCalls, []);
  assert.equal(callsTo("quinipolos", "update").length, 0);
});

test("correction-see stays successful when storing statistics fails", async () => {
  scenario.writeError = { code: "23505", message: "duplicate key" };
  const res = mockRes();

  await getQuinipoloCorrectedById(correctionRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.answer_statistics, scenario.computed);
  assert.equal(res.body.matchday, "J1");
  assert.deepEqual(logMessages(), ["Error storing answer statistics:"]);
  assert.equal(callsTo("quinipolos", "update").length, 0);
});
