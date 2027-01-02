const express = require("express");
const router = express.Router();
const GraphicsController = require("../controllers/GraphicsController");
const { authenticateToken } = require("../middleware/auth");
const { requireGlobalAdmin } = require("../middleware/roles");

// Used by league moderators while correcting a quinipolo.
router.post("/generate", authenticateToken, GraphicsController.generate);
router.get(
  "/teams",
  authenticateToken,
  requireGlobalAdmin,
  GraphicsController.generateTeams
);

module.exports = router;
