const test = require("node:test");
const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_KEY = "test-service-key";

const calls = [];
const supabaseJsPath = require.resolve("@supabase/supabase-js");
require.cache[supabaseJsPath] = {
  id: supabaseJsPath,
  filename: supabaseJsPath,
  loaded: true,
  exports: {
    createClient(...args) {
      const client = { auth: {}, marker: calls.length };
      calls.push(args);
      return client;
    },
  },
};

const {
  supabase,
  supabaseAuth,
  serverAuthOptions,
} = require("../services/supabaseClient");

test("server clients do not persist sessions and token checks use a separate client", () => {
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call[0], process.env.SUPABASE_URL);
    assert.equal(call[1], process.env.SUPABASE_SERVICE_KEY);
    assert.deepEqual(call[2], {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  assert.notEqual(supabase, supabaseAuth);
  assert.deepEqual(serverAuthOptions.auth, calls[0][2].auth);
});
