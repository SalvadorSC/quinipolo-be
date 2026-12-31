// routes/auth.js
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { supabase, supabaseAuth } = require("../services/supabaseClient");
const { validateUsername } = require("../utils/usernameValidation");
const { authenticateToken, readBearerToken } = require("../middleware/auth");
const { ageFromBirthday, isAtLeast18 } = require("../utils/age");
const router = express.Router();

// Email confirmation means the browser often has no session yet. A matching
// auth user created moments ago is enough; the body cannot name someone else.
const SIGNUP_WINDOW_MS = 30 * 60 * 1000;

const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.SIGNUP_RATE_LIMIT || 20),
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

function rejection(status, error) {
  return { status, body: { error, message: error } };
}

async function resolveEmailSignupUser(req) {
  const token = readBearerToken(req);
  if (token) {
    const { data, error } = await supabaseAuth.auth.getUser(token);
    if (error || !data?.user) return rejection(401, "Invalid session");
    const user = data.user;
    if (req.body?.userId && req.body.userId !== user.id) {
      return rejection(400, "Could not verify the new account");
    }
    return { user };
  }

  const userId = req.body?.userId;
  const email =
    typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!userId || !email) {
    return rejection(400, "User ID and email are required");
  }

  const { data, error } = await supabaseAuth.auth.admin.getUserById(userId);
  const user = data?.user;
  if (error || !user) return rejection(400, "Could not verify the new account");

  const userEmail = String(user.email || "").trim().toLowerCase();
  if (!userEmail || userEmail !== email) {
    return rejection(400, "Email does not match the new account");
  }

  const createdAt = new Date(user.created_at).getTime();
  const ageMs = Date.now() - createdAt;
  if (!Number.isFinite(createdAt) || ageMs < -60 * 1000 || ageMs > SIGNUP_WINDOW_MS) {
    return rejection(400, "Signup verification expired. Sign in and try again.");
  }

  return { user };
}

function emailsMatch(authUser, bodyEmail) {
  if (typeof bodyEmail !== "string" || bodyEmail.trim() === "") return true;
  return (
    bodyEmail.trim().toLowerCase() ===
    String(authUser.email || "").trim().toLowerCase()
  );
}

async function insertProfile({ user, username, fullName, birthday }) {
  const age = ageFromBirthday(birthday);
  if (age === null) {
    return rejection(400, "A valid birthday is required");
  }
  if (age < 18) {
    return rejection(400, "You must be 18 or older to sign up");
  }

  const { error: profileError } = await supabase.from("profiles").insert({
    id: user.id,
    role: "user",
    username,
    email: user.email,
    full_name: fullName,
    birthday,
    is_user_over_18: isAtLeast18(birthday),
  });

  if (profileError) {
    console.error("Error creating profile:", profileError.code || "unknown");
    if (profileError.code === "23505") {
      return rejection(400, "A user with this email already exists");
    }
    return rejection(500, "Could not create profile");
  }

  return { profileCreated: true };
}

// Google sign-in already has a session, so the token is the identity.
router.post("/google-signup", signupLimiter, authenticateToken, async (req, res) => {
  try {
    const user = req.user;
    const { fullName, username, birthday } = req.body || {};

    if (!user.email) {
      return res.status(400).json({ error: "Email is required", message: "Email is required" });
    }
    if (!emailsMatch(user, req.body?.email)) {
      return res.status(400).json({
        error: "Email does not match the signed-in account",
        message: "Email does not match the signed-in account",
      });
    }

    if (username) {
      const validation = await validateUsername(username);
      if (!validation.isValid) {
        return res.status(400).json({ error: validation.error, message: validation.error });
      }
    }

    let finalUsername = username;
    if (!finalUsername) {
      const emailPrefix = String(user.email).split("@")[0];
      finalUsername = emailPrefix;
      let counter = 1;
      let testUsername = finalUsername;
      while (true) {
        const { data: existingUser } = await supabase
          .from("profiles")
          .select("username")
          .eq("username", testUsername)
          .maybeSingle();

        if (!existingUser) {
          finalUsername = testUsername;
          break;
        }
        testUsername = `${emailPrefix}${counter}`;
        counter++;
        if (counter > 50) {
          return res.status(500).json({ error: "Could not choose a username" });
        }
      }
    }

    const { data: existingProfile, error: profileCheckError } = await supabase
      .from("profiles")
      .select("id, username, role")
      .eq("id", user.id)
      .maybeSingle();

    if (profileCheckError) {
      console.error("Profile check failed");
      return res.status(500).json({ error: "Could not verify profile" });
    }

    if (existingProfile) {
      return res.status(200).json({
        message: "User profile already exists",
        username: existingProfile.username,
      });
    }

    const created = await insertProfile({
      user,
      username: finalUsername,
      fullName: fullName || String(user.email).split("@")[0],
      birthday,
    });
    if (created.status) {
      return res.status(created.status).json(created.body);
    }

    const { joinLeagueByIdSupabase } = require("../controllers/LeaguesController");
    await joinLeagueByIdSupabase("global", user.id, finalUsername);

    return res.status(201).json({
      message: "Google user profile created successfully",
      username: finalUsername,
    });
  } catch (error) {
    console.error("Error creating Google user");
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

// Signup endpoint. Works without a browser session when email confirmation is on.
router.post("/signup", signupLimiter, async (req, res) => {
  try {
    const { username, fullName, leagues, birthday } = req.body || {};

    if (!username || username.trim().length === 0) {
      return res.status(400).json({
        error: "Username is required and cannot be empty",
        message: "Username is required and cannot be empty",
      });
    }

    const validation = await validateUsername(username);
    if (!validation.isValid) {
      return res.status(400).json({ error: validation.error, message: validation.error });
    }

    const resolved = await resolveEmailSignupUser(req);
    if (resolved.status) return res.status(resolved.status).json(resolved.body);
    const user = resolved.user;
    if (!emailsMatch(user, req.body?.email)) {
      return res.status(400).json({
        error: "Email does not match the new account",
        message: "Email does not match the new account",
      });
    }

    const { data: existingProfile, error: profileCheckError } = await supabase
      .from("profiles")
      .select("id, username")
      .eq("id", user.id)
      .maybeSingle();

    if (profileCheckError) {
      console.error("Profile check failed");
      return res.status(500).json({ error: "Could not verify profile" });
    }

    const { joinLeagueByIdSupabase } = require("../controllers/LeaguesController");

    if (!existingProfile) {
      const created = await insertProfile({
        user,
        username: username.trim(),
        fullName,
        birthday,
      });
      if (created.status) return res.status(created.status).json(created.body);
    }

    if (leagues && leagues.includes("global")) {
      await joinLeagueByIdSupabase("global", user.id, username.trim());
    }

    return res.status(existingProfile ? 200 : 201).json({
      message: existingProfile
        ? "User profile already exists"
        : "User profile created successfully",
    });
  } catch (error) {
    console.error("Error creating user");
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

module.exports = router;
