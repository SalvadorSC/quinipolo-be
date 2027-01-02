// routes/quinipolos.js
const express = require("express");
const router = express.Router();
const QuinipolosController = require("../controllers/QuinipolosController");
const AnswerController = require("../controllers/AnswerController");
const {
  authenticateToken,
  optionalAuthenticate,
} = require("../middleware/auth");

router.post("/", authenticateToken, QuinipolosController.createNewQuinipolo);

router.post(
  "/all-leagues",
  authenticateToken,
  QuinipolosController.createQuinipoloForAllLeagues
);

router.post(
  "/managed-leagues",
  authenticateToken,
  QuinipolosController.createQuinipoloForManagedLeagues
);

router.get("/", authenticateToken, QuinipolosController.getAllQuinipolo);

router.get(
  "/quinipolo/:id",
  optionalAuthenticate,
  QuinipolosController.getQuinipoloById
);

router.get(
  "/quinipolo/:id/correction-see",
  optionalAuthenticate,
  QuinipolosController.getQuinipoloCorrectedById
);

router.post(
  "/quinipolo/:id/submit-correction",
  authenticateToken,
  QuinipolosController.correctQuinipolo
);

router.get(
  "/quinipolo/:id/answers-see",
  authenticateToken,
  QuinipolosController.getQuinipoloAnswersAndCorrections
);

router.post(
  "/quinipolo/:id/submit-correction-edit",
  authenticateToken,
  QuinipolosController.editQuinipoloCorrection
);

router.post(
  "/quinipolo/answers",
  authenticateToken,
  AnswerController.submitQuinipoloAnswer
);

router.patch(
  "/quinipolo/:id/delete",
  authenticateToken,
  QuinipolosController.setQuinipoloAsDeleted
);

module.exports = router;
