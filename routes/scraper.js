// routes/scraper.js
const express = require("express");
const router = express.Router();
const ScraperController = require("../controllers/ScraperController");
const { authenticateToken } = require("../middleware/auth");

// Match search when creating a quinipolo. Any signed-in user can call it;
// the profile API still reports hasScraperAccess so existing apps keep working.
router.get("/matches", authenticateToken, ScraperController.getMatches);
router.get("/results", authenticateToken, ScraperController.getResults);

module.exports = router;
