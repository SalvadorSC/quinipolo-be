// controllers/LeaguesController.js
const Leaderboard = require("../models/Leaderboard");
const User = require("../models/User");
const { supabase } = require("../services/supabaseClient");
const {
  countEq,
  fetchAllEq,
  fetchProfilesByIds,
} = require("../services/batchedQuery");
const { GLOBAL_LEAGUE_ID } = require("../config");
const {
  isLeagueFinished,
  rejectIfLeagueFinished,
} = require("../services/leagueStatus");
const {
  canReadLeague,
  isLeagueMember,
  isLeagueModerator,
  loadViewer,
  viewerCanRead,
} = require("../middleware/roles");

function actorId(req, res) {
  if (!req.user?.id) {
    res.sendStatus(401);
    return null;
  }
  return req.user.id;
}

function redactQuinipoloRows(rows, reveal) {
  if (!Array.isArray(rows)) return [];
  if (reveal) return rows;
  return rows.map((row) => {
    if (!row || row.has_been_corrected) return row;
    if (row.end_date && new Date(row.end_date) < new Date()) return row;
    if (!Object.prototype.hasOwnProperty.call(row, "correct_answers")) return row;
    return { ...row, correct_answers: [] };
  });
}

const getAllLeaguesData = async (req, res) => {
  try {
    const result = await buildAllLeaguesResponse(req.user?.id || null);
    res.status(200).json(result);
  } catch (error) {
    console.error("Error fetching leagues:", error);
    res.status(500).send("Internal Server Error");
  }
};

// Member rows for one league, with usernames. Profile query failures throw.
// A single missing profile row is "unknown"; a failed lookup is not.
async function loadLeagueParticipants(leagueId) {
  const memberships = await fetchAllEq(supabase, {
    table: "user_leagues",
    columns: "user_id, role",
    column: "league_id",
    value: leagueId,
  });
  if (memberships.length === 0) return [];

  const profiles = await fetchProfilesByIds(
    supabase,
    memberships.map((row) => row.user_id)
  );
  const usernames = new Map(
    profiles.map((profile) => [profile.id, profile.username])
  );
  return memberships.map((membership) => ({
    user_id: membership.user_id,
    username: usernames.get(membership.user_id) || "unknown",
    role: membership.role,
  }));
}

// Helper to build enriched leagues list. The list does not include member
// rows — only the count — so a 400-member league does not fan out into a
// profiles `.in(id)` that the API gateway rejects.
const buildAllLeaguesResponse = async (viewerUserId) => {
  const viewer = await loadViewer(viewerUserId);
  const { data: leagues, error: leaguesError } = await supabase
    .from("leagues")
    .select("*");
  if (leaguesError) throw leaguesError;

  // The list only tells the caller about their own pending join request.
  // Other people's requests stay on the moderator detail view.
  let ownPetitions = [];
  if (viewerUserId) {
    const { data: petitionsData, error: petitionsError } = await supabase
      .from("league_petitions")
      .select("id, user_id, username, status, type, date, league_id")
      .eq("user_id", viewerUserId)
      .eq("type", "participant")
      .eq("status", "pending");
    if (petitionsError) throw petitionsError;
    ownPetitions = petitionsData || [];
  }

  const visible = (leagues || []).filter((league) =>
    viewerCanRead(viewer, league)
  );

  const result = await Promise.all(
    visible.map(async (league) => {
      const participantsCount = await countEq(supabase, {
        table: "user_leagues",
        column: "league_id",
        value: league.id,
      });

      const participantPetitions = ownPetitions
        .filter((petition) => petition.league_id === league.id)
        .map((petition) => ({
          _id: petition.id,
          userId: petition.user_id,
          username: petition.username,
          status: petition.status,
          date: petition.date,
        }));

      return {
        ...league,
        participantsCount,
        participantPetitions,
        moderatorPetitions: [],
      };
    })
  );

  return result;
};

const getLeagueData = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;

    // 1. Get league info with creator details
    const { data: league, error: leagueError } = await supabase
      .from("leagues")
      .select(
        `
        *,
        creator:profiles!leagues_created_by_fkey(username, full_name)
      `
      )
      .eq("id", leagueId)
      .single();

    if (leagueError || !league) {
      return res.status(404).json({ error: "League not found" });
    }

    if (!(await canReadLeague(req.user?.id, league))) {
      return res.status(404).json({ error: "League not found" });
    }

    const revealModeratorData = req.user?.id
      ? await isLeagueModerator(req.user.id, leagueId)
      : false;

    // FE will handle hiding special leagues like "Test" for non-moderators

    // 2. Members and usernames. An unbatched profiles `.in(id)` of all 400
    // members is the prod 500 on GET /api/leagues/:id (35-byte body
    // {"error":"TypeError: fetch failed"}). Batches stay under that URL limit.
    let participants;
    try {
      participants = await loadLeagueParticipants(leagueId);
    } catch (participantsError) {
      console.error("Error loading league participants:", participantsError);
      return res
        .status(500)
        .json({ error: participantsError.message || "Internal Server Error" });
    }

    // Petitions include other people's names. Only moderators receive them.
    let participantPetitions = [];
    let moderatorPetitions = [];
    if (revealModeratorData) {
      const { data: petitionsData } = await supabase
        .from("league_petitions")
        .select("id, user_id, username, status, type, date")
        .eq("league_id", leagueId);
      if (petitionsData) {
        participantPetitions = petitionsData
          .filter((p) => p.type === "participant")
          .map((p) => ({
            _id: p.id,
            userId: p.user_id,
            username: p.username,
            status: p.status,
            date: p.date,
          }));
        moderatorPetitions = petitionsData
          .filter((p) => p.type === "moderator")
          .map((p) => ({
            _id: p.id,
            userId: p.user_id,
            username: p.username,
            status: p.status,
            date: p.date,
          }));
      }
    }

    // 5. Get quinipolos to answer and correct
    const { data: quinipolosToAnswer, error: quinipolosError } = await supabase
      .from("quinipolos")
      .select("*")
      .eq("league_id", leagueId)
      .eq("has_been_corrected", false)
      .eq("is_deleted", false)
      .gte("end_date", new Date().toISOString());

    const { data: leaguesToCorrect, error: correctError } = await supabase
      .from("quinipolos")
      .select("*")
      .eq("league_id", leagueId)
      .eq("has_been_corrected", false)
      .eq("is_deleted", false)
      .lt("end_date", new Date().toISOString());

    res.status(200).json({
      ...league,
      participants,
      participantPetitions,
      moderatorPetitions,
      quinipolosToAnswer: redactQuinipoloRows(
        quinipolosToAnswer || [],
        revealModeratorData
      ),
      leaguesToCorrect: redactQuinipoloRows(
        leaguesToCorrect || [],
        revealModeratorData
      ),
      moderatorArray: participants
        .filter((p) => p.role === "moderator")
        .map((p) => p.username),
    });
  } catch (error) {
    res.status(500).send("Internal Server Error");
  }
};

// create new league - Updated for Supabase and Stripe integration
const createNewLeague = async (req, res) => {
  try {
    const userId = actorId(req, res);
    if (!userId) return;
    const { leagueName, isPrivate, tier } = req.body;
    // Accept either icon_style or iconStyle (camelCase) from request. For
    // backwards compatibility, if legacy flat fields are provided, compose
    // a minimal icon_style object from them.
    const iconStyle =
      req.body.icon_style ||
      req.body.iconStyle ||
      (req.body.icon ||
      req.body.accent_color ||
      req.body.accentColor ||
      req.body.icon_color ||
      req.body.iconColor
        ? {
            icon: req.body.icon || null,
            accent_color: req.body.accent_color || req.body.accentColor || null,
            icon_color: req.body.icon_color || req.body.iconColor || null,
          }
        : null);

    if (!leagueName || !tier) {
      return res
        .status(400)
        .json({ error: "Name or leagueName, and tier, are required" });
    }

    // Check if user has permission to create leagues
    const { data: userProfile, error: userError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();

    if (userError || !userProfile) {
      return res.status(404).json({ error: "User not found" });
    }

    // For now, allow any user to create a league (payment will be handled by Stripe)
    // In the future, you might want to check if user has moderator role or active subscription

    // Create the league in Supabase (align with DB: league_name)
    const { data: newLeague, error: leagueError } = await supabase
      .from("leagues")
      .insert({
        league_name: leagueName,
        description: req.body.description || null,
        is_private: isPrivate || false,
        tier: tier,
        created_by: userId,
        status: "active",
        icon_style: iconStyle,
      })
      .select()
      .single();

    if (leagueError) {
      console.error("Error creating league:", leagueError);
      return res.status(500).json({ error: "Failed to create league" });
    }

    // Add creator as moderator to the league
    const { error: userLeagueError } = await supabase
      .from("user_leagues")
      .insert({
        user_id: userId,
        league_id: newLeague.id,
        role: "moderator",
      });

    if (userLeagueError) {
      console.error("Error adding user to league:", userLeagueError);
    }

    // Create leaderboard entry for the creator
    const { error: leaderboardError } = await supabase
      .from("leaderboard")
      .insert({
        user_id: userId,
        league_id: newLeague.id,
        points: 0,
        full_correct_quinipolos: 0,
        n_quinipolos_participated: 0,
      });

    if (leaderboardError) {
      console.error("Error creating leaderboard entry:", leaderboardError);
    }

    // Normalize response fields for FE compatibility
    const normalizedAccent = newLeague.icon_style?.accent_color || null;
    const normalizedIcon = newLeague.icon_style?.icon || null;
    res.status(201).json({
      id: newLeague.id,
      league_name: newLeague.league_name,
      isPrivate: newLeague.is_private,
      tier: newLeague.tier,
      createdBy: newLeague.created_by,
      status: newLeague.status,
      icon: normalizedIcon,
      icon_style: newLeague.icon_style || null,
      accent_color: normalizedAccent,
    });
  } catch (error) {
    console.error("Error creating league:", error);
    res.status(500).send("Internal Server Error");
  }
};

const updateLeague = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;
    const { leagueName, description } = req.body;
    // Accept either icon_style or iconStyle; compose from legacy flat fields if present
    const iconStyle =
      req.body.icon_style ||
      req.body.iconStyle ||
      (req.body.icon ||
      req.body.accent_color ||
      req.body.accentColor ||
      req.body.icon_color ||
      req.body.iconColor
        ? {
            icon: req.body.icon || null,
            accent_color: req.body.accent_color || req.body.accentColor || null,
            icon_color: req.body.icon_color || req.body.iconColor || null,
          }
        : null);

    // Update the league in Supabase
    const { data: updatedLeague, error: updateError } = await supabase
      .from("leagues")
      .update({
        league_name: leagueName,
        description: description,
        icon_style: iconStyle,
        updated_at: new Date().toISOString(),
      })
      .eq("id", leagueId)
      .select()
      .single();

    if (updateError) {
      console.error("Error updating league:", updateError);
      return res
        .status(500)
        .json({ error: updateError?.message || "Failed to update league" });
    }

    res.status(200).json(updatedLeague);
  } catch (error) {
    console.error("Error updating league:", error);
    res.status(500).send("Internal Server Error");
  }
};

const deleteLeague = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;

    // Delete the league from Supabase
    const { error: deleteError } = await supabase
      .from("leagues")
      .delete()
      .eq("id", leagueId);

    if (deleteError) {
      console.error("Error deleting league:", deleteError);
      return res.status(500).json({ error: "Failed to delete league" });
    }

    res.status(200).json({ message: "League deleted successfully" });
  } catch (error) {
    console.error("Error deleting league:", error);
    res.status(500).send("Internal Server Error");
  }
};

const joinLeague = async (req, res) => {
  try {
    const userId = actorId(req, res);
    if (!userId) return;
    const leagueId = req.params?.leagueId || req.body?.leagueId;
    if (!leagueId) {
      return res.status(400).json({ error: "League id is required" });
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, username")
      .eq("id", userId)
      .single();

    if (profileError || !profile) {
      console.error("Error finding user profile");
      return res.status(404).json({ error: "User not found" });
    }

    const { data: leagueRow, error: leagueLookupError } = await supabase
      .from("leagues")
      .select("id, is_private, status")
      .eq("id", leagueId)
      .maybeSingle();

    if (leagueLookupError) {
      console.error("Error fetching league for join");
      return res.status(500).json({ error: "Error fetching league" });
    }
    if (!leagueRow) {
      return res.status(404).json({ error: "League not found" });
    }
    // A private league is joined by an approved request or a share link.
    if (leagueRow.is_private === true) {
      return res.status(400).json({
        error: "Private leagues require an invitation or an approved request",
        message: "Private leagues require an invitation or an approved request",
      });
    }

    const joinResult = await joinLeagueByIdSupabase(
      leagueId,
      profile.id,
      profile.username
    );
    if (joinResult && rejectIfLeagueFinished(res, joinResult.league)) {
      return;
    }

    // Get updated league data
    const { data: league, error: leagueError } = await supabase
      .from("leagues")
      .select("*")
      .eq("id", leagueId)
      .single();

    if (leagueError) {
      console.error("Error fetching league:", leagueError);
      return res.status(500).json({ error: "Error fetching league" });
    }

    res.status(200).json(league);
  } catch (error) {
    console.error("Error joining league:", error);
    res.status(500).send("Internal Server Error");
  }
};

// Old MongoDB-based joinLeagueById function - deprecated
// const joinLeagueById = async (leagueId, username) => {
//   try {
//     console.log("Joining league (by Id)", username, leagueId);
//     // first find league, then save the user to the league
//     const league = await Leagues.findOne({ leagueId: leagueId });
//     checkLeaguesAndUpdateUser(leagueId, username);

//     // check if user is already in the league
//     if (league.participants.includes(username)) {
//       return;
//     }

//     const leaderboard = await Leaderboard.findOne({
//       leagueId: leagueId,
//     });

//     // if participant is in leaderboard
//     if (
//       leaderboard.participantsLeaderboard.find(
//         (participant) => participant.username === username
//       )
//     ) {
//       return;
//     }

//     leaderboard.participantsLeaderboard.push({
//       username: username,
//       points: 0,
//       fullCorrectQuinipolos: 0,
//       nQuinipolosParticipated: 0,
//     });
//     await leaderboard.save();

//     league.participants.push(username);
//     await league.save();
//   } catch (error) {
//     console.error("Error joining league:", error);
//   }
// };

// Check if a league exists by ID. Returns league id if exists, null if not found, false on error
const checkLeagueExistsById = async (leagueId) => {
  try {
    const { data: league, error } = await supabase
      .from("leagues")
      .select("id")
      .eq("id", leagueId)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        return null; // not found
      }
      console.error("Error checking league by id:", error);
      return false;
    }

    return league.id;
  } catch (error) {
    console.error("Error checking league existence:", error);
    return false;
  }
};

// Wrapper: check if the Global league exists by ID
const ensureGlobalLeagueExists = async () => {
  return await checkLeagueExistsById(GLOBAL_LEAGUE_ID);
};

// Update moderators for a league: set provided user_ids as moderators, others as participants
const updateLeagueModerators = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;
    const { moderatorIds } = req.body;

    if (!Array.isArray(moderatorIds)) {
      return res.status(400).json({ error: "moderatorIds must be an array" });
    }

    // Ensure league exists and retrieve creator (cannot be demoted)
    const { data: leagueRow, error: leagueErr } = await supabase
      .from("leagues")
      .select("id, created_by, status")
      .eq("id", leagueId)
      .single();
    if (leagueErr) {
      if (leagueErr.code === "PGRST116") {
        return res.status(404).json({ error: "League not found" });
      }
      console.error("Error fetching league:", leagueErr);
      return res.status(500).json({ error: leagueErr.message || "Error" });
    }

    const creatorId = leagueRow.created_by;

    // Fetch current memberships
    const { data: userLeagues, error: ulErr } = await supabase
      .from("user_leagues")
      .select("user_id, role")
      .eq("league_id", leagueId);
    if (ulErr) {
      console.error("Error fetching user_leagues:", ulErr);
      return res.status(500).json({ error: ulErr.message || "Error" });
    }

    const currentUserIds = new Set((userLeagues || []).map((u) => u.user_id));
    const moderatorIdSet = new Set(moderatorIds);

    // Ensure creator stays moderator
    if (creatorId && !moderatorIdSet.has(creatorId)) {
      moderatorIdSet.add(creatorId);
    }

    // Adding someone who is not already a member is a join.
    const addsNewMember = [...moderatorIdSet].some(
      (userId) => !currentUserIds.has(userId)
    );
    if (addsNewMember && rejectIfLeagueFinished(res, leagueRow)) {
      return;
    }

    // Upsert memberships for provided moderatorIds
    for (const userId of moderatorIdSet) {
      if (currentUserIds.has(userId)) {
        const current = (userLeagues || []).find((u) => u.user_id === userId);
        if (current && current.role !== "moderator") {
          const { error: updErr } = await supabase
            .from("user_leagues")
            .update({ role: "moderator" })
            .eq("user_id", userId)
            .eq("league_id", leagueId);
          if (updErr) console.error("Error promoting to moderator:", updErr);
        }
      } else {
        const { error: insErr } = await supabase
          .from("user_leagues")
          .insert({ user_id: userId, league_id: leagueId, role: "moderator" });
        if (insErr)
          console.error("Error inserting moderator membership:", insErr);

        // Ensure leaderboard entry exists
        const { data: existingLb, error: lbCheckErr } = await supabase
          .from("leaderboard")
          .select("user_id")
          .eq("user_id", userId)
          .eq("league_id", leagueId)
          .maybeSingle();
        if (!existingLb && !lbCheckErr) {
          const { error: lbInsErr } = await supabase
            .from("leaderboard")
            .insert({
              user_id: userId,
              league_id: leagueId,
              points: 0,
              n_quinipolos_participated: 0,
              full_correct_quinipolos: 0,
            });
          if (lbInsErr) console.error("Error inserting leaderboard:", lbInsErr);
        }
      }
    }

    // Demote any existing moderators not in the list (except creator)
    for (const ul of userLeagues || []) {
      const shouldBeModerator = moderatorIdSet.has(ul.user_id);
      if (
        !shouldBeModerator &&
        ul.role === "moderator" &&
        ul.user_id !== creatorId
      ) {
        const { error: demoteErr } = await supabase
          .from("user_leagues")
          .update({ role: "participant" })
          .eq("user_id", ul.user_id)
          .eq("league_id", leagueId);
        if (demoteErr) console.error("Error demoting moderator:", demoteErr);
      }
    }

    // Return updated league view aligned to getLeagueData
    const response = await buildLeagueResponse(leagueId);
    return res.status(200).json(response);
  } catch (err) {
    console.error("Error updating league moderators:", err);
    return res.status(500).send("Internal Server Error");
  }
};

// Supabase version of joinLeagueById
const joinLeagueByIdSupabase = async (leagueId, userId, username) => {
  try {
    console.log("Joining league (Supabase)", username, leagueId);

    // Alias "global" joins whatever GLOBAL_LEAGUE_ID points at.
    // After the 2026-27 cutover that is the free system league (no Stripe).
    if (leagueId === "global") {
      const globalLeagueId = await ensureGlobalLeagueExists();
      if (!globalLeagueId) {
        console.error("Failed to ensure global league exists");
        return;
      }
      leagueId = globalLeagueId; // Use the actual UUID instead of "global"
    }

    // Check if user is already in the league
    const { data: existingUserLeague, error: checkError } = await supabase
      .from("user_leagues")
      .select("*")
      .eq("user_id", userId)
      .eq("league_id", leagueId)
      .single();

    if (checkError && checkError.code !== "PGRST116") {
      console.error("Error checking existing user league:", checkError);
      return;
    }

    if (existingUserLeague) {
      console.log("User already in league");
      return;
    }

    const { data: league, error: leagueStatusError } = await supabase
      .from("leagues")
      .select("id, status")
      .eq("id", leagueId)
      .maybeSingle();

    if (leagueStatusError) {
      console.error("Error fetching league for join:", leagueStatusError);
      return;
    }

    // Same gate as scheduling a quinipolo: finished seasons stay readable
    // but cannot take new members. Already-members above stay idempotent.
    if (isLeagueFinished(league)) {
      console.log("Refusing join: league is finished", leagueId);
      return { league };
    }

    // Add user to user_leagues table
    const { error: userLeagueError } = await supabase
      .from("user_leagues")
      .insert({
        user_id: userId,
        league_id: leagueId,
        role: "participant",
      });

    if (userLeagueError) {
      console.error("Error adding user to league:", userLeagueError);
      return;
    }

    // Check if user already has a leaderboard entry
    const { data: existingLeaderboard, error: leaderboardCheckError } =
      await supabase
        .from("leaderboard")
        .select("*")
        .eq("user_id", userId)
        .eq("league_id", leagueId)
        .single();

    if (leaderboardCheckError && leaderboardCheckError.code !== "PGRST116") {
      console.error(
        "Error checking existing leaderboard:",
        leaderboardCheckError
      );
      return;
    }

    if (existingLeaderboard) {
      console.log("User already has leaderboard entry");
      return;
    }

    // Add user to leaderboard
    const { error: leaderboardError } = await supabase
      .from("leaderboard")
      .insert({
        user_id: userId,
        league_id: leagueId,
        points: 0,
        n_quinipolos_participated: 0,
        full_correct_quinipolos: 0,
      });

    if (leaderboardError) {
      console.error("Error adding user to leaderboard:", leaderboardError);
      return;
    }

    console.log("Successfully joined league:", leagueId, "for user:", username);
  } catch (error) {
    console.error("Error joining league (Supabase):", error);
  }
};

// Legacy addLeagueImage removed (Mongo-based). Use icon field in Supabase `leagues` instead.

// Helper to map petition type to Supabase JSONB column name
const getPetitionColumnName = (petitionType) =>
  petitionType === "moderator"
    ? "moderator_petitions"
    : "participant_petitions";

// Build league response similar to getLeagueData
const buildLeagueResponse = async (leagueId) => {
  const { data: league, error: leagueError } = await supabase
    .from("leagues")
    .select(
      `
        *,
        creator:profiles!leagues_created_by_fkey(username, full_name)
      `
    )
    .eq("id", leagueId)
    .single();

  if (leagueError || !league)
    throw leagueError || new Error("League not found");

  const participants = await loadLeagueParticipants(leagueId);

  // Fetch petitions from league_petitions table (align with getLeagueData)
  let participantPetitions = [];
  let moderatorPetitions = [];
  const { data: petitionsData, error: petitionsError } = await supabase
    .from("league_petitions")
    .select("id, user_id, username, status, type, date")
    .eq("league_id", leagueId);
  if (!petitionsError && petitionsData) {
    participantPetitions = petitionsData
      .filter((p) => p.type === "participant")
      .map((p) => ({
        _id: p.id,
        userId: p.user_id,
        username: p.username,
        status: p.status,
        date: p.date,
      }));
    moderatorPetitions = petitionsData
      .filter((p) => p.type === "moderator")
      .map((p) => ({
        _id: p.id,
        userId: p.user_id,
        username: p.username,
        status: p.status,
        date: p.date,
      }));
  }

  const { data: quinipolosToAnswer } = await supabase
    .from("quinipolos")
    .select("*")
    .eq("league_id", leagueId)
    .eq("has_been_corrected", false)
    .eq("is_deleted", false)
    .gte("end_date", new Date().toISOString());

  const { data: leaguesToCorrect } = await supabase
    .from("quinipolos")
    .select("*")
    .eq("league_id", leagueId)
    .eq("has_been_corrected", false)
    .eq("is_deleted", false)
    .lt("end_date", new Date().toISOString());

  return {
    ...league,
    icon: league.icon_style?.icon,
    accent_color: league.icon_style?.accent_color,
    participants,
    participantPetitions,
    moderatorPetitions,
    quinipolosToAnswer: quinipolosToAnswer || [],
    leaguesToCorrect: leaguesToCorrect || [],
    moderatorArray: participants
      .filter((p) => p.role === "moderator")
      .map((p) => p.username),
  };
};

const createPetition = async (req, res, petitionType) => {
  try {
    const leagueId = req.params.leagueId;
    const userId = actorId(req, res);
    if (!userId) return;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, username")
      .eq("id", userId)
      .single();
    if (profileError || !profile) {
      return res.status(404).json({ error: "User not found" });
    }
    const username = profile.username;

    if (petitionType === "moderator" && !(await isLeagueMember(userId, leagueId))) {
      return res
        .status(403)
        .json({ error: "Only league members can request moderation" });
    }

    // Ensure league exists
    const { error: leagueError } = await supabase
      .from("leagues")
      .select("id")
      .eq("id", leagueId)
      .single();
    if (leagueError) {
      if (leagueError.code === "PGRST116") {
        return res.status(404).json({ error: "League not found" });
      }
      console.error("Supabase error fetching league:", leagueError);
      return res
        .status(500)
        .json({ error: leagueError?.message || "Error fetching league" });
    }

    // Check existing pending
    const { data: existingPending, error: pendingError } = await supabase
      .from("league_petitions")
      .select("id")
      .eq("league_id", leagueId)
      .eq("user_id", userId)
      .eq("type", petitionType)
      .eq("status", "pending")
      .maybeSingle();
    if (pendingError && pendingError.code !== "PGRST116") {
      console.error("Error checking pending petition:", pendingError);
      return res.status(500).send("Internal Server Error");
    }
    if (existingPending) {
      return res.status(400).send("User already has a pending petition");
    }

    // Flip cancelled to pending if exists
    const { data: cancelled, error: cancelledError } = await supabase
      .from("league_petitions")
      .select("id")
      .eq("league_id", leagueId)
      .eq("user_id", userId)
      .eq("type", petitionType)
      .eq("status", "cancelled")
      .maybeSingle();
    if (cancelledError && cancelledError.code !== "PGRST116") {
      console.error("Error checking cancelled petition:", cancelledError);
      return res.status(500).send("Internal Server Error");
    }

    if (cancelled) {
      const { error: updateErr } = await supabase
        .from("league_petitions")
        .update({ status: "pending", date: new Date().toISOString() })
        .eq("id", cancelled.id);
      if (updateErr) {
        console.error("Error updating petition to pending:", updateErr);
        return res.status(500).send("Internal Server Error");
      }
    } else {
      const { error: insertErr } = await supabase
        .from("league_petitions")
        .insert({
          league_id: leagueId,
          user_id: userId,
          username,
          type: petitionType,
          status: "pending",
          date: new Date().toISOString(),
        });
      if (insertErr) {
        console.error("Error creating petition:", insertErr);
        return res.status(500).send("Internal Server Error");
      }
    }

    // For LeagueList flow, return the list the caller is allowed to see.
    const listResponse = await buildAllLeaguesResponse(userId);
    return res.status(200).json(listResponse);
  } catch (error) {
    console.error(`Error creating ${petitionType} petition:`, error);
    res.status(500).send("Internal Server Error");
  }
};

const updatePetitionStatus = async (
  req,
  res,
  petitionType,
  newStatus,
  addToArray
) => {
  try {
    const leagueId = req.params.leagueId;
    const petitionId = req.params.petitionId;
    const actor = actorId(req, res);
    if (!actor) return;

    if (newStatus !== "cancelled") {
      if (!(await isLeagueModerator(actor, leagueId))) {
        return res
          .status(403)
          .json({ error: "Only league moderators can do this" });
      }
    }

    // Fetch petition row
    const { data: petitionRow, error: petitionError } = await supabase
      .from("league_petitions")
      .select("id, user_id, username, type, status")
      .eq("id", petitionId)
      .eq("league_id", leagueId)
      .maybeSingle();
    if (petitionError && petitionError.code !== "PGRST116") {
      console.error("Error fetching petition:", petitionError);
      return res.status(500).send("Internal Server Error");
    }
    if (!petitionRow) {
      return res.status(404).json({ error: "Petition not found" });
    }

    if (newStatus === "cancelled") {
      const moderator = await isLeagueModerator(actor, leagueId);
      if (petitionRow.user_id !== actor && !moderator) {
        return res
          .status(403)
          .json({ error: "Only the requester can cancel this" });
      }
    }

    // Accepting a petition for someone who is not already a member is a join.
    // Refuse before the petition is marked accepted.
    if (addToArray && newStatus === "accepted") {
      const { data: existingMembership, error: membershipError } =
        await supabase
          .from("user_leagues")
          .select("user_id")
          .eq("user_id", petitionRow.user_id)
          .eq("league_id", leagueId)
          .maybeSingle();

      if (membershipError) {
        console.error("Error checking user_leagues:", membershipError);
        return res.status(500).send("Internal Server Error");
      }

      if (!existingMembership) {
        const { data: leagueRow, error: leagueStatusError } = await supabase
          .from("leagues")
          .select("id, status")
          .eq("id", leagueId)
          .maybeSingle();
        if (leagueStatusError) {
          console.error("Error fetching league status:", leagueStatusError);
          return res.status(500).send("Internal Server Error");
        }
        if (rejectIfLeagueFinished(res, leagueRow)) {
          return;
        }
      }
    }

    // Update status
    const { error: updateError } = await supabase
      .from("league_petitions")
      .update({ status: newStatus })
      .eq("id", petitionId)
      .eq("league_id", leagueId);
    if (updateError) {
      console.error(`Error updating ${petitionType} petition:`, updateError);
      return res.status(500).send("Internal Server Error");
    }

    // If accepted, update user_leagues/leaderboard roles or membership
    if (addToArray && newStatus === "accepted") {
      // Ensure user is in user_leagues
      const { data: existingUserLeague, error: checkError } = await supabase
        .from("user_leagues")
        .select("*")
        .eq("user_id", petitionRow.user_id)
        .eq("league_id", leagueId)
        .single();

      if (checkError && checkError.code !== "PGRST116") {
        console.error("Error checking user_leagues:", checkError);
      }

      const roleToSet =
        petitionType === "moderator" ? "moderator" : "participant";

      if (existingUserLeague) {
        // Update role if needed
        if (existingUserLeague.role !== roleToSet) {
          const { error: roleUpdateError } = await supabase
            .from("user_leagues")
            .update({ role: roleToSet })
            .eq("user_id", petitionRow.user_id)
            .eq("league_id", leagueId);
          if (roleUpdateError) {
            console.error("Error updating role:", roleUpdateError);
          }
        }
      } else {
        // Insert membership
        const { error: insertError } = await supabase
          .from("user_leagues")
          .insert({
            user_id: petitionRow.user_id,
            league_id: leagueId,
            role: roleToSet,
          });
        if (insertError) {
          console.error("Error inserting user_leagues:", insertError);
        }
      }

      // Ensure leaderboard entry exists
      const { data: existingLeaderboard, error: leaderboardCheckError } =
        await supabase
          .from("leaderboard")
          .select("*")
          .eq("user_id", petitionRow.user_id)
          .eq("league_id", leagueId)
          .single();
      if (leaderboardCheckError && leaderboardCheckError.code !== "PGRST116") {
        console.error("Error checking leaderboard:", leaderboardCheckError);
      }
      if (!existingLeaderboard) {
        const { error: leaderboardError } = await supabase
          .from("leaderboard")
          .insert({
            user_id: petitionRow.user_id,
            league_id: leagueId,
            points: 0,
            n_quinipolos_participated: 0,
            full_correct_quinipolos: 0,
          });
        if (leaderboardError) {
          console.error("Error inserting leaderboard:", leaderboardError);
        }
      }
    }

    const response = await buildLeagueResponse(leagueId);
    return res.status(200).json(response);
  } catch (error) {
    console.error(`Error updating ${petitionType} petition:`, error);
    res.status(500).send("Internal Server Error");
  }
};

const getPetitions = async (req, res, petitionType) => {
  try {
    const leagueId = req.params.leagueId;
    // Ensure league exists
    const { error: leagueError } = await supabase
      .from("leagues")
      .select("id")
      .eq("id", leagueId)
      .single();
    if (leagueError) {
      if (leagueError.code === "PGRST116") {
        return res.status(404).json({ error: "League not found" });
      }
      console.error("Supabase error fetching league:", leagueError);
      return res
        .status(500)
        .json({ error: leagueError?.message || "Error fetching league" });
    }
    const { data, error } = await supabase
      .from("league_petitions")
      .select("id, user_id, username, status, type, date")
      .eq("league_id", leagueId)
      .eq("type", petitionType);
    if (error) {
      console.error("Error fetching petitions:", error);
      return res.status(500).send("Internal Server Error");
    }
    const mapped = (data || []).map((p) => ({
      _id: p.id,
      userId: p.user_id,
      username: p.username,
      status: p.status,
      date: p.date,
    }));
    res.status(200).json(mapped);
  } catch (error) {
    console.error(`Error fetching ${petitionType} petitions:`, error);
    res.status(500).send("Internal Server Error");
  }
};

// PETITIONS
const createModerationPetition = (req, res) =>
  createPetition(req, res, "moderator");
const createParticipantPetition = (req, res) =>
  createPetition(req, res, "participant");

// MODERATION PETITIONS
const acceptModerationPetition = (req, res) =>
  updatePetitionStatus(req, res, "moderator", "accepted", true);

const rejectModerationPetition = (req, res) =>
  updatePetitionStatus(req, res, "moderator", "rejected", false);

const cancelModerationPetition = (req, res) =>
  updatePetitionStatus(req, res, "moderator", "cancelled", false);

// PARTICIPANT PETITIONS
const acceptParticipantPetition = (req, res) =>
  updatePetitionStatus(req, res, "participant", "accepted", true);

const rejectParticipantPetition = (req, res) =>
  updatePetitionStatus(req, res, "participant", "rejected", false);

const cancelParticipantPetition = (req, res) =>
  updatePetitionStatus(req, res, "participant", "cancelled", false);

// GET PETITIONS
const getModerationPetitions = (req, res) =>
  getPetitions(req, res, "moderator");
const getParticipantPetitions = (req, res) =>
  getPetitions(req, res, "participant");

// SHARE LINK FUNCTIONALITY
const generateShareLink = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;
    const userId = actorId(req, res);
    if (!userId) return;
    const { expiresInDays = 7, maxUses = null } = req.body || {};

    if (!(await isLeagueModerator(userId, leagueId))) {
      return res
        .status(403)
        .json({ error: "Only moderators can generate share links" });
    }

    // Generate secure random token
    const crypto = require("crypto");
    const shareToken = crypto.randomBytes(32).toString("hex");

    // Calculate expiration date
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + (expiresInDays || 7));

    // Create share link
    const { data: shareLink, error: shareLinkError } = await supabase
      .from("league_share_links")
      .insert({
        league_id: leagueId,
        created_by: userId,
        share_token: shareToken,
        expires_at: expiresAt.toISOString(),
        max_uses: maxUses,
        uses_count: 0,
        is_active: true,
      })
      .select()
      .single();

    if (shareLinkError) {
      console.error("Error creating share link:", shareLinkError);
      return res.status(500).json({ error: "Failed to create share link" });
    }

    // Return only the share token - frontend will build the complete URL
    res.status(201).json({
      shareToken,
      expiresAt: shareLink.expires_at,
      maxUses: shareLink.max_uses,
      usesCount: shareLink.uses_count,
    });
  } catch (error) {
    console.error("Error generating share link:", error);
    res.status(500).send("Internal Server Error");
  }
};

const joinLeagueByShareLink = async (req, res) => {
  try {
    const { shareToken } = req.params;
    const userId = actorId(req, res);
    if (!userId) return;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, username")
      .eq("id", userId)
      .single();
    if (profileError || !profile) {
      return res.status(404).json({ error: "User not found" });
    }
    const username = profile.username;

    // Find the share link
    const { data: shareLink, error: shareLinkError } = await supabase
      .from("league_share_links")
      .select("*")
      .eq("share_token", shareToken)
      .eq("is_active", true)
      .single();

    if (shareLinkError || !shareLink) {
      return res.status(404).json({ error: "Invalid or expired share link" });
    }

    // Check if link has expired
    if (new Date() > new Date(shareLink.expires_at)) {
      return res.status(410).json({ error: "Share link has expired" });
    }

    // Check if link has reached max uses
    if (shareLink.max_uses && shareLink.uses_count >= shareLink.max_uses) {
      return res
        .status(410)
        .json({ error: "Share link has reached maximum uses" });
    }

    // Check if user is already in the league
    const { data: existingUserLeague, error: checkError } = await supabase
      .from("user_leagues")
      .select("*")
      .eq("user_id", userId)
      .eq("league_id", shareLink.league_id)
      .single();

    if (checkError && checkError.code !== "PGRST116") {
      console.error("Error checking existing user league:", checkError);
      return res
        .status(500)
        .json({ error: "Error checking league membership" });
    }

    if (existingUserLeague) {
      return res
        .status(400)
        .json({ error: "User is already a member of this league" });
    }

    // Add user to the league
    const joinResult = await joinLeagueByIdSupabase(
      shareLink.league_id,
      userId,
      username
    );
    if (joinResult && rejectIfLeagueFinished(res, joinResult.league)) {
      return;
    }

    // Increment uses count
    const { error: updateError } = await supabase
      .from("league_share_links")
      .update({
        uses_count: shareLink.uses_count + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", shareLink.id);

    if (updateError) {
      console.error("Error updating share link usage:", updateError);
      // Don't fail the request, just log the error
    }

    // Get league information to return
    const { data: league, error: leagueError } = await supabase
      .from("leagues")
      .select("id, league_name, description")
      .eq("id", shareLink.league_id)
      .single();

    if (leagueError) {
      console.error("Error fetching league:", leagueError);
      return res
        .status(500)
        .json({ error: "Error fetching league information" });
    }

    res.status(200).json({
      message: "Successfully joined league",
      league: {
        id: league.id,
        league_name: league.league_name,
        description: league.description,
      },
    });
  } catch (error) {
    console.error("Error joining league by share link:", error);
    res.status(500).send("Internal Server Error");
  }
};

const getShareLinks = async (req, res) => {
  try {
    const leagueId = req.params.leagueId;
    const userId = actorId(req, res);
    if (!userId) return;

    if (!(await isLeagueModerator(userId, leagueId))) {
      return res
        .status(403)
        .json({ error: "Only moderators can view share links" });
    }

    // Get all share links for the league
    const { data: shareLinks, error: shareLinksError } = await supabase
      .from("league_share_links")
      .select("*")
      .eq("league_id", leagueId)
      .order("created_at", { ascending: false });

    if (shareLinksError) {
      console.error("Error fetching share links:", shareLinksError);
      return res.status(500).json({ error: "Error fetching share links" });
    }

    // Format the response - frontend will build the complete URL
    const formattedLinks = shareLinks.map((link) => ({
      id: link.id,
      shareToken: link.share_token,
      expiresAt: link.expires_at,
      maxUses: link.max_uses,
      usesCount: link.uses_count,
      isActive: link.is_active,
      createdAt: link.created_at,
      createdBy: link.created_by,
    }));

    res.status(200).json(formattedLinks);
  } catch (error) {
    console.error("Error fetching share links:", error);
    res.status(500).send("Internal Server Error");
  }
};

const deactivateShareLink = async (req, res) => {
  try {
    const { leagueId, shareLinkId } = req.params;
    const userId = actorId(req, res);
    if (!userId) return;

    if (!(await isLeagueModerator(userId, leagueId))) {
      return res
        .status(403)
        .json({ error: "Only moderators can deactivate share links" });
    }

    // Deactivate the share link
    const { error: updateError } = await supabase
      .from("league_share_links")
      .update({
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", shareLinkId)
      .eq("league_id", leagueId);

    if (updateError) {
      console.error("Error deactivating share link:", updateError);
      return res.status(500).json({ error: "Error deactivating share link" });
    }

    res.status(200).json({ message: "Share link deactivated successfully" });
  } catch (error) {
    console.error("Error deactivating share link:", error);
    res.status(500).send("Internal Server Error");
  }
};

module.exports = {
  getAllLeaguesData,
  getLeagueData,
  createNewLeague,
  deleteLeague,
  updateLeague,
  joinLeague,
  createModerationPetition,
  getModerationPetitions,
  acceptModerationPetition,
  rejectModerationPetition,
  cancelModerationPetition,
  createParticipantPetition,
  acceptParticipantPetition,
  rejectParticipantPetition,
  cancelParticipantPetition,
  getParticipantPetitions,
  joinLeagueByIdSupabase,
  ensureGlobalLeagueExists,
  updateLeagueModerators,
  generateShareLink,
  joinLeagueByShareLink,
  getShareLinks,
  deactivateShareLink,
};
