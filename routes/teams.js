// routes/teams.js
const express = require("express");
const router = express.Router();
const TeamsController = require("../controllers/TeamsController");
const { authenticateToken } = require("../middleware/auth");
const { requireGlobalAdmin } = require("../middleware/roles");

// Public team catalogs used by the quinipolo form and the offline team map.
router.get("/all", TeamsController.getAllTeams);
router.get("/waterpolo", TeamsController.getWaterpoloTeams);

router.get(
  "/waterpolo/full",
  authenticateToken,
  requireGlobalAdmin,
  TeamsController.getWaterpoloTeamsFull
);

router.get(
  "/waterpolo/duplicates",
  authenticateToken,
  requireGlobalAdmin,
  TeamsController.getDuplicateGroups
);
router.post(
  "/merge",
  authenticateToken,
  requireGlobalAdmin,
  TeamsController.mergeTeams
);
router.get(
  "/quinipolo-count",
  authenticateToken,
  requireGlobalAdmin,
  TeamsController.getQuinipoloCountForTeam
);

router.patch(
  "/:id",
  authenticateToken,
  requireGlobalAdmin,
  TeamsController.updateTeam
);

module.exports = router;
