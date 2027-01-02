const express = require("express");
const router = express.Router();
const LeagueStripeController = require("../controllers/LeagueStripeController");
const { authenticateToken } = require("../middleware/auth");

router.post(
  "/create-checkout-session",
  authenticateToken,
  LeagueStripeController.createLeagueCheckoutSession
);

// Webhook is mounted at app level before express.json in app.js

router.get("/tiers", LeagueStripeController.getLeagueTiers);

router.get(
  "/verify-subscription/:leagueId/:userId",
  authenticateToken,
  LeagueStripeController.verifyLeagueSubscription
);

router.get(
  "/session/:sessionId",
  authenticateToken,
  LeagueStripeController.getCheckoutSessionStatus
);

module.exports = router;
