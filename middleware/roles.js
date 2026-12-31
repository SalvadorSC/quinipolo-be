const { supabase } = require("../services/supabaseClient");

const ADMIN_ROLES = new Set(["admin", "system_admin"]);

async function getProfileRole(userId) {
  if (!userId) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data?.role || null;
}

async function isGlobalAdmin(userId) {
  const role = await getProfileRole(userId);
  return ADMIN_ROLES.has(role);
}

async function getLeagueMembership(userId, leagueId) {
  if (!userId || !leagueId) return null;
  const { data, error } = await supabase
    .from("user_leagues")
    .select("role")
    .eq("league_id", leagueId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function isLeagueMember(userId, leagueId) {
  if (await isGlobalAdmin(userId)) return true;
  const membership = await getLeagueMembership(userId, leagueId);
  return Boolean(membership);
}

async function isLeagueModerator(userId, leagueId) {
  if (await isGlobalAdmin(userId)) return true;
  const membership = await getLeagueMembership(userId, leagueId);
  return membership?.role === "moderator";
}

async function loadLeague(leagueId) {
  if (!leagueId) return null;
  const { data, error } = await supabase
    .from("leagues")
    .select("id, is_private, created_by, status")
    .eq("id", leagueId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function isPrivateLeague(league) {
  return league?.is_private === true;
}

async function canReadLeague(userId, league) {
  if (!league) return false;
  if (!isPrivateLeague(league)) return true;
  if (!userId) return false;
  if (league.created_by && league.created_by === userId) return true;
  return isLeagueMember(userId, league.id);
}

async function loadViewer(userId) {
  if (!userId) {
    return { userId: null, admin: false, memberships: new Map() };
  }
  const admin = await isGlobalAdmin(userId);
  const { data, error } = await supabase
    .from("user_leagues")
    .select("league_id, role")
    .eq("user_id", userId);
  if (error) throw error;
  return {
    userId,
    admin,
    memberships: new Map(
      (data || []).map((row) => [row.league_id, row.role])
    ),
  };
}

function viewerCanRead(viewer, league) {
  if (!league) return false;
  if (!isPrivateLeague(league)) return true;
  if (!viewer?.userId) return false;
  if (viewer.admin) return true;
  if (league.created_by && league.created_by === viewer.userId) return true;
  return viewer.memberships.has(league.id);
}

function viewerModerates(viewer, leagueId) {
  if (!viewer?.userId) return false;
  if (viewer.admin) return true;
  return viewer.memberships.get(leagueId) === "moderator";
}

function requireGlobalAdmin(req, res, next) {
  isGlobalAdmin(req.user && req.user.id)
    .then((ok) => {
      if (ok) return next();
      return res.status(403).json({ error: "Admin only" });
    })
    .catch((error) => {
      console.error("Admin check failed:", error.message || error);
      return res.sendStatus(500);
    });
}

function requireLeagueModerator(req, res, next) {
  const leagueId = req.params.leagueId;
  isLeagueModerator(req.user && req.user.id, leagueId)
    .then((ok) => {
      if (ok) return next();
      return res
        .status(403)
        .json({ error: "Only league moderators can do this" });
    })
    .catch((error) => {
      console.error("Moderator check failed:", error.message || error);
      return res.sendStatus(500);
    });
}

function requireLeagueOwnerOrAdmin(req, res, next) {
  const leagueId = req.params.leagueId;
  const userId = req.user && req.user.id;
  Promise.all([loadLeague(leagueId), isGlobalAdmin(userId)])
    .then(([league, admin]) => {
      if (!league) return res.status(404).json({ error: "League not found" });
      if (admin || league.created_by === userId) return next();
      return res
        .status(403)
        .json({ error: "Only the league owner can do this" });
    })
    .catch((error) => {
      console.error("Owner check failed:", error.message || error);
      return res.sendStatus(500);
    });
}

module.exports = {
  getProfileRole,
  isGlobalAdmin,
  isLeagueMember,
  isLeagueModerator,
  loadLeague,
  isPrivateLeague,
  canReadLeague,
  loadViewer,
  viewerCanRead,
  viewerModerates,
  requireGlobalAdmin,
  requireLeagueModerator,
  requireLeagueOwnerOrAdmin,
};
