const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

process.env.REACT_APP_ENV = "development";
process.env.STRIPE_SECRET_KEY_TEST =
  "sk_test_0000000000000000000000000000000000000000000000000000000000000000";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
process.env.GLOBAL_LEAGUE_ID = "11111111-1111-4111-8111-111111111111";
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_KEY = "test-service-key";
process.env.API_RATE_LIMIT_PER_MINUTE = "10000";
process.env.SIGNUP_RATE_LIMIT = "100";
process.env.FRONTEND_URL = "http://localhost:3001";

const GLOBAL_ID = process.env.GLOBAL_LEAGUE_ID;
const PUBLIC_ID = "22222222-2222-4222-8222-222222222222";
const PRIVATE_ID = "33333333-3333-4333-8333-333333333333";
const OPEN_QUIZ = "44444444-4444-4444-8444-444444444444";
const CLOSED_QUIZ = "55555555-5555-4555-8555-555555555555";
const PRIVATE_QUIZ = "66666666-6666-4666-8666-666666666666";

const db = {
  profiles: [
    { id: "user-1", role: "user", username: "marinap", email: "ana@example.com", full_name: "Ana" },
    { id: "user-2", role: "user", username: "robertok", email: "bob@example.com", full_name: "Bob" },
    { id: "mod-1", role: "user", username: "moderator", email: "mod@example.com", full_name: "Mod" },
    { id: "admin-1", role: "admin", username: "rootuser", email: "admin@example.com", full_name: "Admin" },
  ],
  leagues: [
    {
      id: GLOBAL_ID,
      league_name: "Global",
      is_private: false,
      created_by: "admin-1",
      status: "active",
      description: "Global",
    },
    {
      id: PUBLIC_ID,
      league_name: "Public Liga",
      is_private: false,
      created_by: "mod-1",
      status: "active",
      description: "Open",
    },
    {
      id: PRIVATE_ID,
      league_name: "Private Liga",
      is_private: true,
      created_by: "mod-1",
      status: "active",
      description: "Closed",
    },
  ],
  user_leagues: [
    { user_id: "user-1", league_id: PUBLIC_ID, role: "participant" },
    { user_id: "mod-1", league_id: PUBLIC_ID, role: "moderator" },
    { user_id: "mod-1", league_id: PRIVATE_ID, role: "moderator" },
    { user_id: "user-1", league_id: GLOBAL_ID, role: "participant" },
  ],
  league_petitions: [
    {
      id: "pet-ana",
      league_id: PUBLIC_ID,
      user_id: "user-1",
      username: "marinap",
      status: "pending",
      type: "participant",
      date: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "pet-bob",
      league_id: PUBLIC_ID,
      user_id: "user-2",
      username: "robertok",
      status: "pending",
      type: "participant",
      date: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "pet-private",
      league_id: PRIVATE_ID,
      user_id: "user-2",
      username: "robertok",
      status: "pending",
      type: "participant",
      date: "2026-12-02T00:00:00.000Z",
    },
  ],
  quinipolos: [
    {
      id: OPEN_QUIZ,
      league_id: PUBLIC_ID,
      quinipolo: [{ homeTeam: "A", awayTeam: "B", gameType: "waterpolo" }],
      end_date: "2099-01-01T00:00:00.000Z",
      is_deleted: false,
      has_been_corrected: false,
      correct_answers: [{ matchNumber: 1, chosenWinner: "secret-winner" }],
      participants_who_answered: [],
    },
    {
      id: CLOSED_QUIZ,
      league_id: PUBLIC_ID,
      quinipolo: [{ homeTeam: "A", awayTeam: "B", gameType: "waterpolo" }],
      end_date: "2020-01-01T00:00:00.000Z",
      is_deleted: false,
      has_been_corrected: false,
      correct_answers: [{ matchNumber: 1, chosenWinner: "late-secret" }],
      participants_who_answered: [],
    },
    {
      id: PRIVATE_QUIZ,
      league_id: PRIVATE_ID,
      quinipolo: [{ homeTeam: "A", awayTeam: "B" }],
      end_date: "2099-01-01T00:00:00.000Z",
      is_deleted: false,
      has_been_corrected: false,
      correct_answers: [{ matchNumber: 1, chosenWinner: "private-secret" }],
      participants_who_answered: [],
    },
  ],
  answers: [],
  leaderboard: [],
  teams: [{ id: "team-1", name: "CN Barcelona", sport: "waterpolo" }],
  notification_tokens: [],
};

const authUsers = [
  {
    id: "fresh-1",
    email: "fresh@example.com",
    created_at: new Date().toISOString(),
  },
  {
    id: "old-1",
    email: "old@example.com",
    created_at: "2020-01-01T00:00:00.000Z",
  },
];

const tokens = {
  "token-user": { id: "user-1", email: "ana@example.com" },
  "token-other": { id: "user-2", email: "bob@example.com" },
  "token-mod": { id: "mod-1", email: "mod@example.com" },
  "token-admin": { id: "admin-1", email: "admin@example.com" },
  "token-new": { id: "new-1", email: "new@example.com" },
};

const signIns = [];

function matches(row, state) {
  const eqs = state.filters.every(([column, value]) => row[column] === value);
  const neqs = state.negs.every(([column, value]) => row[column] !== value);
  const ins = state.ins.every(([column, values]) => values.includes(row[column]));
  const likes = state.likes.every(([column, value]) =>
    String(row[column] || "").toLowerCase() === String(value).toLowerCase()
  );
  return eqs && neqs && ins && likes;
}

function project(row, columns) {
  if (typeof columns !== "string") return { ...row };
  if (columns.includes("leagues!")) {
    const league = db.leagues.find((item) => item.id === row.league_id);
    return {
      ...row,
      leagues: league
        ? {
            league_name: league.league_name,
            is_private: league.is_private,
            created_by: league.created_by,
          }
        : { league_name: "" },
    };
  }
  if (columns.includes("creator:")) {
    const creator = db.profiles.find((item) => item.id === row.created_by);
    return {
      ...row,
      creator: creator
        ? { username: creator.username, full_name: creator.full_name }
        : null,
    };
  }
  return { ...row };
}

function execute(state, mode) {
  if (!db[state.table]) db[state.table] = [];
  const table = db[state.table];
  const rows = table.filter((row) => matches(row, state));

  if (state.op === "insert") {
    const payloads = Array.isArray(state.payload) ? state.payload : [state.payload];
    const inserted = payloads.map((payload) => {
      const row = {
        id: payload.id || `gen-${table.length + 1}-${state.table}`,
        ...payload,
      };
      table.push(row);
      return row;
    });
    return { data: mode === "list" && Array.isArray(state.payload) ? inserted : inserted[0], error: null };
  }

  if (state.op === "update") {
    rows.forEach((row) => Object.assign(row, state.payload));
    if (mode === "single" || mode === "maybe") {
      return rows[0]
        ? { data: rows[0], error: null }
        : { data: null, error: { code: "PGRST116", message: "not found" } };
    }
    return { data: rows, error: null };
  }

  if (state.op === "delete") {
    db[state.table] = table.filter((row) => !rows.includes(row));
    return { data: rows, error: null };
  }

  if (state.head) {
    return { data: null, count: rows.length, error: null };
  }

  let projected = rows.map((row) => project(row, state.columns));
  if (state.range) {
    projected = projected.slice(state.range[0], state.range[1] + 1);
  }
  if (mode === "single") {
    return projected.length === 1
      ? { data: projected[0], error: null }
      : { data: null, error: { code: "PGRST116", message: "not found" } };
  }
  if (mode === "maybe") {
    return projected.length === 0
      ? { data: null, error: null }
      : { data: projected[0], error: null };
  }
  return { data: projected, error: null };
}

function from(table) {
  const state = {
    table,
    op: "select",
    filters: [],
    negs: [],
    ins: [],
    likes: [],
    payload: null,
    head: false,
    columns: "*",
    range: null,
  };
  const builder = {
    select(columns, options) {
      state.columns = columns;
      if (options?.head) state.head = true;
      return builder;
    },
    eq(column, value) {
      state.filters.push([column, value]);
      return builder;
    },
    neq(column, value) {
      state.negs.push([column, value]);
      return builder;
    },
    in(column, values) {
      state.ins.push([column, values]);
      return builder;
    },
    ilike(column, value) {
      state.likes.push([column, value]);
      return builder;
    },
    gte() {
      return builder;
    },
    lt() {
      return builder;
    },
    lte() {
      return builder;
    },
    or() {
      return builder;
    },
    order() {
      return builder;
    },
    range(start, end) {
      state.range = [start, end];
      return builder;
    },
    insert(payload) {
      state.op = "insert";
      state.payload = payload;
      return builder;
    },
    update(payload) {
      state.op = "update";
      state.payload = payload;
      return builder;
    },
    delete() {
      state.op = "delete";
      return builder;
    },
    single() {
      return Promise.resolve(execute(state, "single"));
    },
    maybeSingle() {
      return Promise.resolve(execute(state, "maybe"));
    },
    then(resolve, reject) {
      return Promise.resolve(execute(state, "list")).then(resolve, reject);
    },
  };
  return builder;
}

const authApi = {
  async getUser(token) {
    const user = tokens[token];
    if (!user) return { data: { user: null }, error: { message: "invalid" } };
    return { data: { user }, error: null };
  },
  async signInWithPassword() {
    signIns.push(true);
    return { data: null, error: { message: "disabled" } };
  },
  admin: {
    async getUserById(id) {
      const user = authUsers.find((item) => item.id === id);
      if (!user) return { data: { user: null }, error: { message: "missing" } };
      return { data: { user }, error: null };
    },
  },
};

function stub(relativePath, exports) {
  const id = require.resolve(relativePath);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stub("../services/supabaseClient", {
  supabase: { from, auth: authApi },
  supabaseAuth: { from, auth: authApi },
  serverAuthOptions: {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  },
});

const app = require("../app");

function listen(serverApp) {
  return new Promise((resolve) => {
    const server = serverApp.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function request(server, method, path, { token, body, origin } = {}) {
  const payload = body === undefined ? null : JSON.stringify(body);
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          ...(payload
            ? {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(payload),
              }
            : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(origin ? { origin } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, json, raw, headers: res.headers });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let server;

test.before(async () => {
  server = await listen(app);
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("removed login route is not available and does not sign in", async () => {
  const response = await request(server, "POST", "/api/auth/login", {
    body: { email: "ana@example.com", password: "secret" },
  });
  assert.equal(response.status, 404);
  assert.equal(signIns.length, 0);
});

test("anonymous callers can read public leagues and not private ones", async () => {
  const response = await request(server, "GET", "/api/leagues");
  assert.equal(response.status, 200);
  const ids = response.json.map((league) => league.id);
  assert.equal(ids.includes(PUBLIC_ID), true);
  assert.equal(ids.includes(GLOBAL_ID), true);
  assert.equal(ids.includes(PRIVATE_ID), false);
  const pub = response.json.find((league) => league.id === PUBLIC_ID);
  assert.equal(pub.participantPetitions.length, 0);
  assert.equal(pub.moderatorPetitions.length, 0);
});

test("a member sees only their own pending request", async () => {
  const response = await request(server, "GET", "/api/leagues", {
    token: "token-user",
  });
  assert.equal(response.status, 200);
  assert.equal(
    response.json.some((league) => league.id === PRIVATE_ID),
    false
  );
  const pub = response.json.find((league) => league.id === PUBLIC_ID);
  assert.equal(pub.participantPetitions.length, 1);
  assert.equal(pub.participantPetitions[0].username, "marinap");
});

test("a moderator can see a private league and its requests", async () => {
  const list = await request(server, "GET", "/api/leagues", { token: "token-mod" });
  assert.equal(list.json.some((league) => league.id === PRIVATE_ID), true);

  const hidden = await request(server, "GET", `/api/leagues/${PRIVATE_ID}`);
  assert.equal(hidden.status, 404);

  const stranger = await request(server, "GET", `/api/leagues/${PRIVATE_ID}`, {
    token: "token-user",
  });
  assert.equal(stranger.status, 404);

  const detail = await request(server, "GET", `/api/leagues/${PRIVATE_ID}`, {
    token: "token-mod",
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.participantPetitions.length, 1);
  assert.equal(detail.json.league_name, "Private Liga");
});

test("public league detail hides other people's requests from a participant", async () => {
  const detail = await request(server, "GET", `/api/leagues/${PUBLIC_ID}`, {
    token: "token-user",
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.participantPetitions.length, 0);
  const visible = [
    ...(detail.json.quinipolosToAnswer || []),
    ...(detail.json.leaguesToCorrect || []),
  ];
  const open = visible.find((quiz) => quiz.id === OPEN_QUIZ);
  assert.ok(open);
  assert.deepEqual(open.correct_answers, []);
});

test("league changes use the token, not the body", async () => {
  const missing = await request(server, "POST", "/api/leagues", {
    body: { leagueName: "New", tier: "self_managed", userId: "admin-1" },
  });
  assert.equal(missing.status, 401);

  const created = await request(server, "POST", "/api/leagues", {
    token: "token-user",
    body: {
      leagueName: "Ana Liga",
      tier: "self_managed",
      userId: "admin-1",
      isPrivate: false,
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.createdBy, "user-1");
  const membership = db.user_leagues.find(
    (row) => row.league_id === created.json.id && row.user_id === "user-1"
  );
  assert.equal(membership.role, "moderator");

  const denied = await request(server, "PUT", `/api/leagues/${PUBLIC_ID}`, {
    token: "token-user",
    body: { leagueName: "Hijack" },
  });
  assert.equal(denied.status, 403);

  const updated = await request(server, "PUT", `/api/leagues/${PUBLIC_ID}`, {
    token: "token-mod",
    body: { leagueName: "Public Liga Updated", description: "Open" },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.league_name, "Public Liga Updated");

  const notOwner = await request(server, "DELETE", `/api/leagues/${created.json.id}`, {
    token: "token-other",
  });
  assert.equal(notOwner.status, 403);
  const removed = await request(server, "DELETE", `/api/leagues/${created.json.id}`, {
    token: "token-user",
  });
  assert.equal(removed.status, 200);
});

test("joining uses the signed-in user and blocks private leagues", async () => {
  const before = db.user_leagues.filter((row) => row.user_id === "user-2").length;
  const priv = await request(server, "PUT", `/api/leagues/${PRIVATE_ID}/join`, {
    token: "token-other",
    body: { username: "marinap", leagueId: PUBLIC_ID },
  });
  assert.equal(priv.status, 400);
  assert.equal(
    db.user_leagues.filter((row) => row.user_id === "user-2").length,
    before
  );

  const joined = await request(server, "PUT", `/api/leagues/${PUBLIC_ID}/join`, {
    token: "token-other",
    body: { username: "marinap", leagueId: PRIVATE_ID },
  });
  assert.equal(joined.status, 200);
  assert.equal(
    db.user_leagues.some(
      (row) =>
        row.user_id === "user-2" &&
        row.league_id === PUBLIC_ID &&
        row.role === "participant"
    ),
    true
  );
});

test("only a moderator can accept a petition", async () => {
  const denied = await request(
    server,
    "PUT",
    `/api/leagues/${PRIVATE_ID}/participant-petitions/pet-private/accept`,
    { token: "token-user", body: {} }
  );
  assert.equal(denied.status, 403);
  const accepted = await request(
    server,
    "PUT",
    `/api/leagues/${PRIVATE_ID}/participant-petitions/pet-private/accept`,
    { token: "token-mod", body: {} }
  );
  assert.equal(accepted.status, 200);
  assert.equal(
    db.user_leagues.some(
      (row) => row.user_id === "user-2" && row.league_id === PRIVATE_ID
    ),
    true
  );
});

test("answers are stored for the token user and respect the deadline", async () => {
  const missing = await request(server, "POST", "/api/quinipolos/quinipolo/answers", {
    body: { quinipoloId: OPEN_QUIZ, username: "robertok", answers: [] },
  });
  assert.equal(missing.status, 401);

  const saved = await request(server, "POST", "/api/quinipolos/quinipolo/answers", {
    token: "token-user",
    body: {
      quinipoloId: OPEN_QUIZ,
      username: "robertok",
      answers: [
        {
          matchNumber: 1,
          chosenWinner: "A",
          goalsHomeTeam: "0-2",
          goalsAwayTeam: "3-5",
        },
      ],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(db.answers.length, 1);
  assert.equal(db.answers[0].user_id, "user-1");
  assert.equal(
    db.quinipolos.find((row) => row.id === OPEN_QUIZ).participants_who_answered[0],
    "marinap"
  );

  const late = await request(server, "POST", "/api/quinipolos/quinipolo/answers", {
    token: "token-user",
    body: { quinipoloId: CLOSED_QUIZ, answers: [] },
  });
  assert.equal(late.status, 400);
  assert.equal(late.json.message, "Deadline passed");

  const outsider = await request(server, "POST", "/api/quinipolos/quinipolo/answers", {
    token: "token-admin",
    body: { quinipoloId: PRIVATE_QUIZ, username: "marinap", answers: [] },
  });
  assert.equal(outsider.status, 400);
  assert.equal(db.answers.length, 1);
});

test("unreleased answers stay hidden and private quinipolos stay hidden", async () => {
  const player = await request(server, "GET", `/api/quinipolos/quinipolo/${OPEN_QUIZ}`, {
    token: "token-user",
  });
  assert.equal(player.status, 200);
  assert.deepEqual(player.json.correct_answers, []);

  const moderator = await request(
    server,
    "GET",
    `/api/quinipolos/quinipolo/${OPEN_QUIZ}`,
    { token: "token-mod" }
  );
  assert.equal(moderator.json.correct_answers[0].chosenWinner, "secret-winner");

  const hidden = await request(
    server,
    "GET",
    `/api/quinipolos/quinipolo/${PRIVATE_QUIZ}`,
    { token: "token-user" }
  );
  assert.equal(hidden.status, 404);

  const owner = await request(
    server,
    "GET",
    `/api/quinipolos/quinipolo/${PRIVATE_QUIZ}`,
    { token: "token-mod" }
  );
  assert.equal(owner.status, 200);
});

test("creating or deleting a quinipolo requires the league moderator", async () => {
  const denied = await request(server, "POST", "/api/quinipolos", {
    token: "token-user",
    body: {
      league_id: PUBLIC_ID,
      end_date: "2099-02-01T00:00:00.000Z",
      quinipolo: [{ homeTeam: "A", awayTeam: "B", gameType: "waterpolo" }],
    },
  });
  assert.equal(denied.status, 403);

  const created = await request(server, "POST", "/api/quinipolos", {
    token: "token-mod",
    body: {
      league_id: PUBLIC_ID,
      end_date: "2099-02-01T00:00:00.000Z",
      quinipolo: [{ homeTeam: "A", awayTeam: "B", gameType: "waterpolo" }],
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.league_id, PUBLIC_ID);

  const cannotDelete = await request(
    server,
    "PATCH",
    `/api/quinipolos/quinipolo/${created.json.id}/delete`,
    { token: "token-user" }
  );
  assert.equal(cannotDelete.status, 403);
  const deleted = await request(
    server,
    "PATCH",
    `/api/quinipolos/quinipolo/${created.json.id}/delete`,
    { token: "token-mod" }
  );
  assert.equal(deleted.status, 200);
});

test("profile routes cannot set a role", async () => {
  const anonymous = await request(server, "POST", "/api/users", {
    body: { id: "user-1", role: "admin", username: "marinap" },
  });
  assert.equal(anonymous.status, 401);

  const privileged = await request(server, "POST", "/api/users", {
    token: "token-user",
    body: { role: "admin", username: "marinap" },
  });
  assert.equal(privileged.status, 400);
  assert.equal(db.profiles.find((row) => row.id === "user-1").role, "user");

  const roleEdit = await request(server, "PATCH", "/api/users/me/profile", {
    token: "token-user",
    body: { username: "marinap", role: "admin" },
  });
  assert.equal(roleEdit.status, 400);

  const renamed = await request(server, "PATCH", "/api/users/me/profile", {
    token: "token-user",
    body: { username: "marinaq" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json.username, "marinaq");
  assert.equal(db.profiles.find((row) => row.id === "user-1").role, "user");

  const gone = await request(server, "GET", "/api/users/api/user/role/ana@example.com");
  assert.equal(gone.status, 404);
});

test("email signup verifies the new auth user and computes age on the server", async () => {
  const mismatch = await request(server, "POST", "/api/auth/signup", {
    body: {
      userId: "fresh-1",
      email: "other@example.com",
      username: "freshuser",
      fullName: "Fresh",
      birthday: "1990-01-01",
      leagues: ["global"],
      role: "admin",
      isUserOver18: false,
    },
  });
  assert.equal(mismatch.status, 400);

  const stale = await request(server, "POST", "/api/auth/signup", {
    body: {
      userId: "old-1",
      email: "old@example.com",
      username: "olduserx",
      fullName: "Old",
      birthday: "1990-01-01",
      leagues: ["global"],
    },
  });
  assert.equal(stale.status, 400);

  const young = await request(server, "POST", "/api/auth/signup", {
    body: {
      userId: "fresh-1",
      email: "fresh@example.com",
      username: "freshuser",
      fullName: "Fresh",
      birthday: "2015-01-01",
      leagues: ["global"],
      isUserOver18: true,
    },
  });
  assert.equal(young.status, 400);
  assert.equal(db.profiles.some((row) => row.id === "fresh-1"), false);

  const created = await request(server, "POST", "/api/auth/signup", {
    body: {
      userId: "fresh-1",
      email: "fresh@example.com",
      username: "freshuser",
      fullName: "Fresh",
      birthday: "1990-01-01",
      leagues: ["global"],
      role: "admin",
      isUserOver18: false,
    },
  });
  assert.equal(created.status, 201);
  const profile = db.profiles.find((row) => row.id === "fresh-1");
  assert.equal(profile.role, "user");
  assert.equal(profile.is_user_over_18, true);
  assert.equal(profile.email, "fresh@example.com");
  assert.equal(
    db.user_leagues.some(
      (row) => row.user_id === "fresh-1" && row.league_id === GLOBAL_ID
    ),
    true
  );
});

test("google signup requires the session and ignores the client age flag", async () => {
  const missing = await request(server, "POST", "/api/auth/google-signup", {
    body: {
      userId: "admin-1",
      email: "new@example.com",
      username: "newgoogle",
      birthday: "1990-01-01",
      isUserOver18: true,
    },
  });
  assert.equal(missing.status, 401);

  const young = await request(server, "POST", "/api/auth/google-signup", {
    token: "token-new",
    body: {
      userId: "admin-1",
      email: "someone-else@example.com",
      username: "newgoogle",
      birthday: "2015-06-01",
      isUserOver18: true,
    },
  });
  assert.equal(young.status, 400);
  assert.equal(db.profiles.some((row) => row.id === "new-1"), false);

  const created = await request(server, "POST", "/api/auth/google-signup", {
    token: "token-new",
    body: {
      userId: "admin-1",
      email: "new@example.com",
      username: "newgoogle",
      birthday: "1991-06-01",
      isUserOver18: false,
    },
  });
  assert.equal(created.status, 201);
  const profile = db.profiles.find((row) => row.id === "new-1");
  assert.equal(profile.role, "user");
  assert.equal(profile.is_user_over_18, true);
  assert.equal(profile.email, "new@example.com");
});

test("admin tools and checkout require the right caller", async () => {
  const catalog = await request(server, "GET", "/api/teams/waterpolo");
  assert.equal(catalog.status, 200);
  assert.equal(catalog.json[0].name, "CN Barcelona");

  const scraper = await request(server, "GET", "/api/scraper/matches");
  assert.equal(scraper.status, 401);

  const graphics = await request(server, "GET", "/api/graphics/teams", {
    token: "token-user",
  });
  assert.equal(graphics.status, 403);

  const logos = await request(server, "POST", "/api/logo-mapper/logos/rename", {
    body: { filename: "a.png", hex: "ffffff" },
  });
  assert.equal(logos.status, 401);

  const checkout = await request(server, "POST", "/api/league-stripe/create-checkout-session", {
    body: { tier: "self_managed", leagueName: "Paid", userId: "admin-1" },
  });
  assert.equal(checkout.status, 401);

  const tiers = await request(server, "GET", "/api/league-stripe/tiers");
  assert.equal(tiers.status, 200);
});

test("browser hardening allows the app origins and blocks others", async () => {
  const allowed = await request(server, "GET", "/api/teams/waterpolo", {
    origin: "https://quinipolo.com",
  });
  assert.equal(allowed.headers["access-control-allow-origin"], "https://quinipolo.com");
  assert.equal(allowed.headers["x-powered-by"], undefined);
  assert.equal(allowed.headers["x-content-type-options"], "nosniff");
  assert.ok(allowed.headers["ratelimit-limit"] || allowed.headers["ratelimit"]);

  const capacitor = await request(server, "GET", "/api/teams/waterpolo", {
    origin: "capacitor://localhost",
  });
  assert.equal(capacitor.headers["access-control-allow-origin"], "capacitor://localhost");

  const blocked = await request(server, "GET", "/api/teams/waterpolo", {
    origin: "https://evil.example",
  });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.headers["access-control-allow-origin"], undefined);

  const webhook = await request(server, "POST", "/api/league-stripe/webhook", {
    body: { type: "checkout.session.completed" },
  });
  assert.equal(webhook.status, 400);
});
