const { createClient } = require("@supabase/supabase-js");

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

// Server-side clients must not keep a user session. signInWithPassword on the
// shared service-role client used to replace the service credentials for later
// queries. Never call auth.signIn*, signUp, or refreshSession on `supabase`.
const serverAuthOptions = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

const supabase = createClient(
  supabaseUrl,
  supabaseServiceKey,
  serverAuthOptions
);

// Separate instance used only to verify end-user tokens and to look up a
// brand-new auth user during email signup (no browser session yet).
const supabaseAuth = createClient(
  supabaseUrl,
  supabaseServiceKey,
  serverAuthOptions
);

module.exports = { supabase, supabaseAuth, serverAuthOptions };
