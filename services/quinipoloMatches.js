/**
 * Quinipolo length and Pleno identity.
 *
 * A quinipolo has N matches, 1 through 15. Match numbers are the 1-based
 * position in `quinipolo` (the stored match list). The Pleno is the single
 * match flagged `isGame15: true`. When none is flagged, the Pleno is the
 * last match.
 *
 * Existing quinipolos have 15 matches and the Pleno at match 15, so stored
 * answers (matchNumber 15 plus goal bands) stay valid. A 6-match jornada
 * stores the Pleno answer at matchNumber 6, not 15.
 */

const MIN_MATCHES = 1;
const MAX_MATCHES = 15;

function isFlaggedPleno(match) {
  return match?.isGame15 === true;
}

/**
 * @param {Array|null|undefined} matches
 * @returns {number|null} 1-based Pleno match number, or null when empty or ambiguous
 */
function resolvePlenoMatchNumber(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return null;
  let flagged = null;
  let flaggedCount = 0;
  for (let i = 0; i < matches.length; i++) {
    if (isFlaggedPleno(matches[i])) {
      flagged = i + 1;
      flaggedCount += 1;
    }
  }
  if (flaggedCount > 1) return null;
  if (flaggedCount === 1) return flagged;
  return matches.length;
}

/**
 * Scoring context for a stored quinipolo.
 * An empty match list keeps the historical 15 / Pleno-at-15 rules so a
 * legacy row still scores the way it did before variable-length jornadas.
 * More than one flagged Pleno uses the last flag rather than failing a rescore.
 */
function matchCountForScoring(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return MAX_MATCHES;
  return matches.length;
}

function plenoMatchNumberForScoring(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return MAX_MATCHES;
  const resolved = resolvePlenoMatchNumber(matches);
  if (resolved != null) return resolved;
  for (let i = matches.length - 1; i >= 0; i--) {
    if (isFlaggedPleno(matches[i])) return i + 1;
  }
  return matches.length;
}

function validateQuinipoloMatches(matches) {
  if (!Array.isArray(matches)) {
    return { ok: false, error: "Quinipolo matches must be an array" };
  }
  if (matches.length < MIN_MATCHES || matches.length > MAX_MATCHES) {
    return {
      ok: false,
      error: `A quinipolo must have between ${MIN_MATCHES} and ${MAX_MATCHES} matches`,
    };
  }
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (!match || typeof match !== "object") {
      return { ok: false, error: `Match ${i + 1} is invalid` };
    }
    const home = typeof match.homeTeam === "string" ? match.homeTeam.trim() : "";
    const away = typeof match.awayTeam === "string" ? match.awayTeam.trim() : "";
    if (!home || !away) {
      return {
        ok: false,
        error: `Match ${i + 1} needs a home team and an away team`,
      };
    }
  }
  const plenoMatchNumber = resolvePlenoMatchNumber(matches);
  if (plenoMatchNumber == null) {
    return {
      ok: false,
      error: "Only one match can be the Pleno (isGame15)",
    };
  }
  return {
    ok: true,
    matchCount: matches.length,
    plenoMatchNumber,
  };
}

function normalizeMatchNumber(value) {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (parsed >= 1 && parsed <= MAX_MATCHES) return parsed;
  }
  return value;
}

/**
 * Same cleaning the answer endpoint applied when the Pleno was always match 15:
 * strip a "__index" suffix from the winner, and from Pleno goal bands.
 */
function cleanSubmittedAnswers(answers, plenoMatchNumber) {
  if (!Array.isArray(answers)) return answers;
  return answers.map((answer) => {
    const matchNumber = normalizeMatchNumber(answer?.matchNumber);
    const chosenWinner =
      typeof answer?.chosenWinner === "string"
        ? answer.chosenWinner.split("__")[0]
        : answer?.chosenWinner;
    let goalsHomeTeam = answer?.goalsHomeTeam;
    let goalsAwayTeam = answer?.goalsAwayTeam;
    if (matchNumber === plenoMatchNumber) {
      goalsHomeTeam =
        typeof answer?.goalsHomeTeam === "string"
          ? answer.goalsHomeTeam.split("__")[0]
          : answer?.goalsHomeTeam || "";
      goalsAwayTeam =
        typeof answer?.goalsAwayTeam === "string"
          ? answer.goalsAwayTeam.split("__")[0]
          : answer?.goalsAwayTeam || "";
    }
    return {
      ...answer,
      matchNumber,
      chosenWinner,
      goalsHomeTeam,
      goalsAwayTeam,
    };
  });
}

function validateSubmittedAnswers(answers, { matchCount, plenoMatchNumber }) {
  if (!Array.isArray(answers)) {
    return { ok: false, error: "Invalid answers format" };
  }
  const seen = new Set();
  for (const answer of answers) {
    const matchNumber = answer?.matchNumber;
    if (
      !Number.isInteger(matchNumber) ||
      matchNumber < 1 ||
      matchNumber > matchCount
    ) {
      return { ok: false, error: "Invalid answers format" };
    }
    if (seen.has(matchNumber)) {
      return { ok: false, error: "Invalid answers format" };
    }
    seen.add(matchNumber);
    if (!answer.chosenWinner) {
      return { ok: false, error: "Invalid answers format" };
    }
    if (
      matchNumber === plenoMatchNumber &&
      (!answer.goalsHomeTeam || !answer.goalsAwayTeam)
    ) {
      return { ok: false, error: "Invalid answers format" };
    }
  }
  return { ok: true };
}

function validateCorrectionAnswers(answers, matches) {
  if (!Array.isArray(answers)) {
    return { ok: false, error: "Correction answers must be an array" };
  }
  // Use the scoring context rather than creation rules, so a quinipolo that
  // was stored before this validation can still be corrected.
  const matchCount = matchCountForScoring(matches);
  const plenoMatchNumber = plenoMatchNumberForScoring(matches);
  const seen = new Set();
  for (const answer of answers) {
    const matchNumber = normalizeMatchNumber(answer?.matchNumber);
    if (
      !Number.isInteger(matchNumber) ||
      matchNumber < 1 ||
      matchNumber > matchCount
    ) {
      return {
        ok: false,
        error: `Match number ${answer?.matchNumber} is outside 1-${matchCount}`,
      };
    }
    if (seen.has(matchNumber)) {
      return {
        ok: false,
        error: `Duplicate correction for match ${matchNumber}`,
      };
    }
    seen.add(matchNumber);
    if (answer?.cancelled === true) continue;
    if (!answer?.chosenWinner) {
      return { ok: false, error: `Match ${matchNumber} needs a winner` };
    }
    if (
      matchNumber === plenoMatchNumber &&
      (!answer.goalsHomeTeam || !answer.goalsAwayTeam)
    ) {
      return {
        ok: false,
        error: "The Pleno correction needs goal bands for both teams",
      };
    }
  }
  return { ok: true, matchCount, plenoMatchNumber };
}

/**
 * Points for one player's answers.
 * A normal match scores 1 when the winner matches.
 * The Pleno scores 1 only when the winner and both goal bands match.
 * A cancelled match scores 1 for everyone; a cancelled Pleno also counts
 * as a correct Pleno. A perfect jornada is every match correct, so the
 * total is N rather than a fixed 15. `correct15thGame` keeps its response
 * name and means the Pleno was fully correct.
 */
function scoreUserAnswers(userAnswers, correctedAnswers, options) {
  const matchCount = options.matchCount;
  const plenoMatchNumber = options.plenoMatchNumber;
  const corrected = Array.isArray(correctedAnswers) ? correctedAnswers : [];
  const rows = Array.isArray(userAnswers) ? userAnswers : [];
  let points = 0;
  let correct15thGame = false;

  for (const userAnswer of rows) {
    const correct = corrected.find(
      (c) => c.matchNumber === userAnswer.matchNumber
    );
    if (!correct) continue;

    const isPleno = userAnswer.matchNumber === plenoMatchNumber;

    if (correct.cancelled === true) {
      if (isPleno) {
        correct15thGame = true;
        points += 1;
      } else {
        points += 1;
      }
      continue;
    }

    if (userAnswer.chosenWinner === correct.chosenWinner && !isPleno) {
      points += 1;
    }
    if (isPleno) {
      const exactPleno =
        userAnswer.chosenWinner === correct.chosenWinner &&
        userAnswer.goalsHomeTeam === correct.goalsHomeTeam &&
        userAnswer.goalsAwayTeam === correct.goalsAwayTeam;
      if (exactPleno) {
        correct15thGame = true;
        points += 1;
      }
    }
  }

  const fullCorrectQuinipolo = points === matchCount && correct15thGame;
  return { points, correct15thGame, fullCorrectQuinipolo };
}

/**
 * Previous perfect-jornada flag used when an edit recomputes the leaderboard.
 * `correct15thGame` is not persisted on the answer row, so this stays false
 * for stored results — the same comparison as `points_earned === 15` when
 * the quinipolo has 15 matches.
 */
function wasFullCorrectQuinipolo(storedAnswer, matchCount) {
  return (
    storedAnswer?.points_earned === matchCount &&
    (storedAnswer?.correct15thGame || false)
  );
}

module.exports = {
  MIN_MATCHES,
  MAX_MATCHES,
  resolvePlenoMatchNumber,
  matchCountForScoring,
  plenoMatchNumberForScoring,
  validateQuinipoloMatches,
  normalizeMatchNumber,
  cleanSubmittedAnswers,
  validateSubmittedAnswers,
  validateCorrectionAnswers,
  scoreUserAnswers,
  wasFullCorrectQuinipolo,
};
