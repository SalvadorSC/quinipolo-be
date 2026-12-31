// routes/users.js
const express = require("express");
const router = express.Router();
const UserController = require("../controllers/UserController");
const QuinipolosController = require("../controllers/QuinipolosController");
const { authenticateToken } = require("../middleware/auth");

// Profile creation for an already-authenticated account. Signup routes are the
// normal path; this cannot set a role or another user's id.
router.post("/", authenticateToken, UserController.createUser);

router.get(
  "/me/quinipolos",
  authenticateToken,
  QuinipolosController.getQuinipolosFromUserLeagues
);

router.get(
  "/me/profile",
  authenticateToken,
  UserController.getAllUserInformation
);
router.patch("/me/profile", authenticateToken, UserController.updateMyProfile);

module.exports = router;
