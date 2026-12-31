// routes/leagues.js
const express = require("express");
const router = express.Router();
const LeaguesController = require("../controllers/LeaguesController");
const QuinipolosController = require("../controllers/QuinipolosController");
const LeaderboardController = require("../controllers/LeaderboardController");
const SeedController = require("../controllers/SeedController");
const {
  authenticateToken,
  optionalAuthenticate,
} = require("../middleware/auth");
const {
  requireLeagueModerator,
  requireLeagueOwnerOrAdmin,
} = require("../middleware/roles");

router.get("/", optionalAuthenticate, LeaguesController.getAllLeaguesData);
router.get("/:leagueId", optionalAuthenticate, LeaguesController.getLeagueData);
router.post("/", authenticateToken, LeaguesController.createNewLeague);
router.put(
  "/:leagueId",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.updateLeague
);
router.put(
  "/:leagueId/moderators",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.updateLeagueModerators
);
router.delete(
  "/:leagueId",
  authenticateToken,
  requireLeagueOwnerOrAdmin,
  LeaguesController.deleteLeague
);
router.put("/:leagueId/join", authenticateToken, LeaguesController.joinLeague);

router.post(
  "/:leagueId/request-moderator",
  authenticateToken,
  LeaguesController.createModerationPetition
);
router.post(
  "/:leagueId/request-participant",
  authenticateToken,
  LeaguesController.createParticipantPetition
);

router.get(
  "/:leagueId/moderator-petitions",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.getModerationPetitions
);
router.put(
  "/:leagueId/moderator-petitions/:petitionId/accept",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.acceptModerationPetition
);
router.put(
  "/:leagueId/moderator-petitions/:petitionId/reject",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.rejectModerationPetition
);
router.put(
  "/:leagueId/moderator-petitions/:petitionId/cancel",
  authenticateToken,
  LeaguesController.cancelModerationPetition
);

router.get(
  "/:leagueId/participant-petitions",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.getParticipantPetitions
);
router.put(
  "/:leagueId/participant-petitions/:petitionId/accept",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.acceptParticipantPetition
);
router.put(
  "/:leagueId/participant-petitions/:petitionId/reject",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.rejectParticipantPetition
);
router.put(
  "/:leagueId/participant-petitions/:petitionId/cancel",
  authenticateToken,
  LeaguesController.cancelParticipantPetition
);

router.get(
  "/league/:leagueId/leagueQuinipolos",
  optionalAuthenticate,
  QuinipolosController.getQuinipoloByLeague
);

router.get(
  "/:leagueId/leaderboard",
  optionalAuthenticate,
  LeaderboardController.getLeaderboardByLeagueId
);

router.post(
  "/:leagueId/share-link",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.generateShareLink
);
router.get(
  "/:leagueId/share-links",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.getShareLinks
);
router.put(
  "/:leagueId/share-links/:shareLinkId/deactivate",
  authenticateToken,
  requireLeagueModerator,
  LeaguesController.deactivateShareLink
);

router.post(
  "/join-by-link/:shareToken",
  authenticateToken,
  LeaguesController.joinLeagueByShareLink
);

router.post(
  "/:leagueId/seed-test-data",
  authenticateToken,
  SeedController.seedLeagueTestData
);

module.exports = router;
