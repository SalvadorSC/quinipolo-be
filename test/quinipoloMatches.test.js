const test = require("node:test");
const assert = require("node:assert/strict");

const {
  cleanSubmittedAnswers,
  plenoMatchNumberForScoring,
  scoreUserAnswers,
  validateCorrectionAnswers,
  validateQuinipoloMatches,
  validateSubmittedAnswers,
  wasFullCorrectQuinipolo,
} = require("../services/quinipoloMatches");
const {
  buildAnswerStatistics,
} = require("../services/stats/buildAnswerStatistics");
const { selectMostFailed } = require("../services/stats/selectMostFailed");
const {
  buildMatchResultsFromCorrectionSee,
  imageHasMatches,
} = require("../graphics/utils/matchResultsTransformer");

function matchList(count, plenoIndex) {
  return Array.from({ length: count }, (_, index) => ({
    gameType: "waterpolo",
    homeTeam: `Home ${index + 1}`,
    awayTeam: `Away ${index + 1}`,
    leagueId: index === plenoIndex ? "PDM" : "DHM",
    isGame15: index === plenoIndex,
  }));
}

function winnerAnswers(matches, { plenoGoals, missMatch, missGoals } = {}) {
  const pleno = plenoMatchNumberForScoring(matches);
  return matches.map((match, index) => {
    const matchNumber = index + 1;
    const chosenWinner =
      missMatch === matchNumber ? "empat" : match.homeTeam;
    if (matchNumber !== pleno) return { matchNumber, chosenWinner };
    return {
      matchNumber,
      chosenWinner,
      goalsHomeTeam: missGoals ? "+" : plenoGoals?.home || "-",
      goalsAwayTeam: missGoals ? "-" : plenoGoals?.away || "11/12",
    };
  });
}

function correctedFrom(matches, plenoGoals = { home: "-", away: "11/12" }) {
  const pleno = plenoMatchNumberForScoring(matches);
  return matches.map((match, index) => {
    const matchNumber = index + 1;
    const row = { matchNumber, chosenWinner: match.homeTeam };
    if (matchNumber === pleno) {
      row.goalsHomeTeam = plenoGoals.home;
      row.goalsAwayTeam = plenoGoals.away;
    }
    return row;
  });
}

// Historical loop, copied so a 15-match quinipolo cannot drift.
function legacyScore(userAnswers, correctedAnswers) {
  let points = 0;
  let correct15thGame = false;
  for (const userAnswer of userAnswers) {
    const correct = correctedAnswers.find(
      (c) => c.matchNumber === userAnswer.matchNumber
    );
    if (!correct) continue;
    if (correct.cancelled === true) {
      if (userAnswer.matchNumber === 15) {
        correct15thGame = true;
        points += 1;
      } else {
        points += 1;
      }
      continue;
    }
    if (
      userAnswer.chosenWinner === correct.chosenWinner &&
      userAnswer.matchNumber !== 15
    ) {
      points += 1;
    }
    if (userAnswer.matchNumber === 15) {
      const exact15th =
        userAnswer.chosenWinner === correct.chosenWinner &&
        userAnswer.goalsHomeTeam === correct.goalsHomeTeam &&
        userAnswer.goalsAwayTeam === correct.goalsAwayTeam;
      if (exact15th) {
        correct15thGame = true;
        points += 1;
      }
    }
  }
  return {
    points,
    correct15thGame,
    fullCorrectQuinipolo: points === 15 && correct15thGame,
  };
}

function score15(userAnswers, correctedAnswers) {
  return scoreUserAnswers(userAnswers, correctedAnswers, {
    matchCount: 15,
    plenoMatchNumber: 15,
  });
}

test("creation accepts a 15-match quinipolo and treats match 15 as the Pleno", () => {
  const flagged = validateQuinipoloMatches(matchList(15, 14));
  assert.equal(flagged.ok, true);
  assert.equal(flagged.matchCount, 15);
  assert.equal(flagged.plenoMatchNumber, 15);

  const unflagged = matchList(15, 14).map((match) => ({
    ...match,
    isGame15: false,
  }));
  const fallback = validateQuinipoloMatches(unflagged);
  assert.equal(fallback.ok, true);
  assert.equal(fallback.plenoMatchNumber, 15);
  assert.equal(plenoMatchNumberForScoring(unflagged), 15);
});

test("creation accepts 1 to 15 matches and rejects an empty or 16-match list", () => {
  assert.equal(validateQuinipoloMatches(matchList(1, 0)).ok, true);
  assert.equal(validateQuinipoloMatches(matchList(6, 5)).plenoMatchNumber, 6);
  assert.equal(validateQuinipoloMatches([]).ok, false);
  assert.equal(validateQuinipoloMatches(matchList(16, 15)).ok, false);
  assert.match(validateQuinipoloMatches(matchList(16, 15)).error, /1 and 15/);
});

test("the Pleno is the flagged match, or the last match when none is flagged", () => {
  const flaggedEarly = validateQuinipoloMatches(matchList(6, 2));
  assert.equal(flaggedEarly.ok, true);
  assert.equal(flaggedEarly.plenoMatchNumber, 3);

  const unflagged = matchList(6, 5).map((match) => ({
    ...match,
    isGame15: false,
  }));
  assert.equal(validateQuinipoloMatches(unflagged).plenoMatchNumber, 6);

  const twoFlags = matchList(6, 5);
  twoFlags[1].isGame15 = true;
  const rejected = validateQuinipoloMatches(twoFlags);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /Pleno/);
});

test("creation rejects a match without both teams", () => {
  const matches = matchList(6, 5);
  matches[3].awayTeam = "  ";
  const result = validateQuinipoloMatches(matches);
  assert.equal(result.ok, false);
  assert.match(result.error, /Match 4/);
});

test("15-match scoring matches the previous match-15 rules", () => {
  const matches = matchList(15, 14);
  const corrected = correctedFrom(matches);
  const perfect = winnerAnswers(matches);
  assert.deepEqual(score15(perfect, corrected), legacyScore(perfect, corrected));
  assert.equal(score15(perfect, corrected).points, 15);
  assert.equal(score15(perfect, corrected).fullCorrectQuinipolo, true);

  const goalsWrong = winnerAnswers(matches, { missGoals: true });
  const goalsResult = score15(goalsWrong, corrected);
  assert.deepEqual(goalsResult, legacyScore(goalsWrong, corrected));
  assert.equal(goalsResult.points, 14);
  assert.equal(goalsResult.correct15thGame, false);
  assert.equal(goalsResult.fullCorrectQuinipolo, false);

  const winnerWrong = winnerAnswers(matches, { missMatch: 15 });
  const winnerResult = score15(winnerWrong, corrected);
  assert.deepEqual(winnerResult, legacyScore(winnerWrong, corrected));
  assert.equal(winnerResult.points, 14);
  assert.equal(winnerResult.correct15thGame, false);

  const normalMiss = winnerAnswers(matches, { missMatch: 4 });
  assert.deepEqual(
    score15(normalMiss, corrected),
    legacyScore(normalMiss, corrected)
  );
  assert.equal(score15(normalMiss, corrected).points, 14);
  assert.equal(score15(normalMiss, corrected).correct15thGame, true);
  assert.equal(score15(normalMiss, corrected).fullCorrectQuinipolo, false);

  const cancelledPleno = corrected.map((row) =>
    row.matchNumber === 15 ? { ...row, cancelled: true, chosenWinner: "empat" } : row
  );
  const cancelledScore = score15(perfect, cancelledPleno);
  assert.deepEqual(cancelledScore, legacyScore(perfect, cancelledPleno));
  assert.equal(cancelledScore.points, 15);
  assert.equal(cancelledScore.correct15thGame, true);
  assert.equal(cancelledScore.fullCorrectQuinipolo, true);

  const cancelledOther = corrected.map((row) =>
    row.matchNumber === 2 ? { ...row, cancelled: true } : row
  );
  const otherCancelledUser = winnerAnswers(matches, { missMatch: 2 });
  assert.deepEqual(
    score15(otherCancelledUser, cancelledOther),
    legacyScore(otherCancelledUser, cancelledOther)
  );
  assert.equal(score15(otherCancelledUser, cancelledOther).points, 15);
  assert.equal(score15(otherCancelledUser, cancelledOther).fullCorrectQuinipolo, true);
});

test("a 6-match jornada scores the flagged Pleno and needs all 6 for a pleno", () => {
  const matches = matchList(6, 5);
  const bands = { home: "11/12", away: "+" };
  const corrected = correctedFrom(matches, bands);
  const rules = { matchCount: 6, plenoMatchNumber: 6 };

  const perfect = scoreUserAnswers(
    winnerAnswers(matches, { plenoGoals: bands }),
    corrected,
    rules
  );
  assert.equal(perfect.points, 6);
  assert.equal(perfect.correct15thGame, true);
  assert.equal(perfect.fullCorrectQuinipolo, true);

  const goalsWrong = scoreUserAnswers(
    winnerAnswers(matches, { missGoals: true }),
    corrected,
    rules
  );
  assert.equal(goalsWrong.points, 5);
  assert.equal(goalsWrong.correct15thGame, false);
  assert.equal(goalsWrong.fullCorrectQuinipolo, false);

  const fiveRight = scoreUserAnswers(
    winnerAnswers(matches, { missMatch: 2, plenoGoals: bands }),
    corrected,
    rules
  );
  assert.equal(fiveRight.points, 5);
  assert.equal(fiveRight.correct15thGame, true);
  assert.equal(fiveRight.fullCorrectQuinipolo, false);

  // A leftover matchNumber 15 is not the Pleno and does not score.
  const withPhantom15 = winnerAnswers(matches, { plenoGoals: bands }).concat({
    matchNumber: 15,
    chosenWinner: "Home 6",
    goalsHomeTeam: "11/12",
    goalsAwayTeam: "+",
  });
  assert.deepEqual(
    scoreUserAnswers(withPhantom15, corrected, rules),
    perfect
  );
});

test("when the Pleno is not the last match, only that match needs goal bands", () => {
  const matches = matchList(6, 2);
  const bands = { home: "-", away: "-" };
  const corrected = correctedFrom(matches, bands);
  const rules = { matchCount: 6, plenoMatchNumber: 3 };
  const answers = winnerAnswers(matches, { plenoGoals: bands });
  answers[5].chosenWinner = "Away 6";
  const scored = scoreUserAnswers(answers, corrected, rules);
  assert.equal(scored.points, 5);
  assert.equal(scored.correct15thGame, true);
  assert.equal(scored.fullCorrectQuinipolo, false);

  const bandsWrong = winnerAnswers(matches, { missGoals: true });
  const missed = scoreUserAnswers(bandsWrong, corrected, rules);
  assert.equal(missed.points, 5);
  assert.equal(missed.correct15thGame, false);
});

test("edit recalculation still treats a stored 15 as the previous perfect score", () => {
  assert.equal(
    wasFullCorrectQuinipolo({ points_earned: 15, correct15thGame: true }, 15),
    true
  );
  assert.equal(
    wasFullCorrectQuinipolo({ points_earned: 15, correct15thGame: false }, 15),
    false
  );
  assert.equal(wasFullCorrectQuinipolo({ points_earned: 15 }, 15), false);
  assert.equal(
    wasFullCorrectQuinipolo({ points_earned: 6, correct15thGame: true }, 6),
    true
  );
  assert.equal(
    wasFullCorrectQuinipolo({ points_earned: 6, correct15thGame: true }, 15),
    false
  );
});

test("submitted answers keep team names and require Pleno bands on match N", () => {
  const fifteen = {
    matchCount: 15,
    plenoMatchNumber: 15,
  };
  const raw = [
    { matchNumber: 1, chosenWinner: "CN Catalunya__0" },
    {
      matchNumber: "15",
      chosenWinner: "UE Horta__14",
      goalsHomeTeam: "11/12__14",
      goalsAwayTeam: "+__14",
    },
  ];
  const cleaned = cleanSubmittedAnswers(raw, 15);
  assert.equal(cleaned[0].chosenWinner, "CN Catalunya");
  assert.equal(cleaned[0].matchNumber, 1);
  assert.equal(cleaned[1].matchNumber, 15);
  assert.equal(cleaned[1].chosenWinner, "UE Horta");
  assert.equal(cleaned[1].goalsHomeTeam, "11/12");
  assert.equal(cleaned[1].goalsAwayTeam, "+");
  assert.equal(validateSubmittedAnswers(cleaned, fifteen).ok, true);

  const missingBands = cleanSubmittedAnswers(
    [
      { matchNumber: 15, chosenWinner: "UE Horta", goalsHomeTeam: "", goalsAwayTeam: "+" },
    ],
    15
  );
  assert.equal(validateSubmittedAnswers(missingBands, fifteen).ok, false);

  const partial = cleanSubmittedAnswers(
    [{ matchNumber: 1, chosenWinner: "empat" }],
    15
  );
  assert.equal(validateSubmittedAnswers(partial, fifteen).ok, true);
  assert.equal(validateSubmittedAnswers([], fifteen).ok, true);

  const six = { matchCount: 6, plenoMatchNumber: 6 };
  const sixAnswers = cleanSubmittedAnswers(
    [
      { matchNumber: 1, chosenWinner: "Home 1" },
      {
        matchNumber: 6,
        chosenWinner: "empat",
        goalsHomeTeam: "-",
        goalsAwayTeam: "11/12",
      },
    ],
    6
  );
  assert.equal(validateSubmittedAnswers(sixAnswers, six).ok, true);
  const phantom = cleanSubmittedAnswers(
    [{ matchNumber: 15, chosenWinner: "Home 6", goalsHomeTeam: "-", goalsAwayTeam: "+" }],
    6
  );
  assert.equal(validateSubmittedAnswers(phantom, six).ok, false);

  const duplicated = [
    { matchNumber: 1, chosenWinner: "Home 1" },
    { matchNumber: 1, chosenWinner: "Away 1" },
  ];
  assert.equal(validateSubmittedAnswers(duplicated, six).ok, false);
});

test("correction accepts a 15-match Pleno and rejects match 15 on a 6-match jornada", () => {
  const fifteen = matchList(15, 14);
  const fifteenCorrection = correctedFrom(fifteen);
  fifteenCorrection[5].cancelled = true;
  fifteenCorrection[5].chosenWinner = "empat";
  assert.equal(validateCorrectionAnswers(fifteenCorrection, fifteen).ok, true);

  const missingPlenoBands = correctedFrom(fifteen).map((row) =>
    row.matchNumber === 15
      ? { matchNumber: 15, chosenWinner: "Home 15" }
      : row
  );
  assert.equal(validateCorrectionAnswers(missingPlenoBands, fifteen).ok, false);

  const six = matchList(6, 5);
  const sixCorrection = correctedFrom(six, { home: "-", away: "+" });
  assert.equal(validateCorrectionAnswers(sixCorrection, six).ok, true);
  assert.equal(validateCorrectionAnswers(sixCorrection, six).plenoMatchNumber, 6);

  const cancelledPleno = sixCorrection.map((row) =>
    row.matchNumber === 6
      ? { matchNumber: 6, cancelled: true }
      : row
  );
  assert.equal(validateCorrectionAnswers(cancelledPleno, six).ok, true);

  assert.equal(
    validateCorrectionAnswers(
      [{ matchNumber: 15, chosenWinner: "Home 6", goalsHomeTeam: "-", goalsAwayTeam: "+" }],
      six
    ).ok,
    false
  );
});

test("statistics cover every match and put goal bands on the Pleno", () => {
  const fifteen = matchList(15, 14);
  const answers = [
    {
      answers: fifteen.map((match, index) => ({
        matchNumber: index + 1,
        chosenWinner: index === 0 ? match.homeTeam : match.awayTeam,
        goalsHomeTeam: index === 14 ? "-" : undefined,
        goalsAwayTeam: index === 14 ? "11/12" : undefined,
      })),
    },
    {
      answers: fifteen.map((match, index) => ({
        matchNumber: index + 1,
        chosenWinner: "empat",
        goalsHomeTeam: index === 14 ? "+" : undefined,
        goalsAwayTeam: index === 14 ? "+" : undefined,
      })),
    },
    {
      answers: [{ matchNumber: 1, chosenWinner: "Home 1" }],
    },
  ];
  const stats = buildAnswerStatistics(fifteen, answers, "2026-12-01T00:00:00.000Z");
  assert.equal(stats.matches.length, 15);
  assert.equal(stats.total_responses, 3);
  assert.equal(stats.matches[0].statistics.homeTeam.count, 2);
  assert.equal(stats.matches[0].statistics.homeTeam.percentage, 66.67);
  assert.equal(stats.matches[0].statistics.goals, undefined);
  assert.equal(stats.matches[14].matchNumber, 15);
  assert.equal(stats.matches[14].statistics.goals.homeTeam["-"].count, 1);
  assert.equal(stats.matches[14].statistics.goals.homeTeam["+"].count, 1);
  assert.equal(stats.matches[14].statistics.goals.awayTeam["11/12"].count, 1);
  assert.equal(stats.matches[14].statistics.empat.count, 1);

  const six = matchList(6, 5);
  const sixStats = buildAnswerStatistics(
    six,
    [
      {
        answers: [
          { matchNumber: 6, chosenWinner: "Home 6", goalsHomeTeam: "-", goalsAwayTeam: "+" },
        ],
      },
    ],
    "2026-12-01T00:00:00.000Z"
  );
  assert.equal(sixStats.matches.length, 6);
  assert.equal(sixStats.matches.some((match) => match.matchNumber === 15), false);
  assert.equal(sixStats.matches[4].statistics.goals, undefined);
  assert.equal(sixStats.matches[5].statistics.goals.homeTeam["-"].count, 1);
  assert.equal(sixStats.matches[5].statistics.goals.awayTeam["+"].percentage, 100);
});

test("most-failed uses the N matches and can be the Pleno", () => {
  const six = matchList(6, 5);
  const statistics = buildAnswerStatistics(six, [
    {
      answers: six.map((match, index) => ({
        matchNumber: index + 1,
        chosenWinner: index === 5 ? "Away 6" : match.homeTeam,
      })),
    },
    {
      answers: six.map((match, index) => ({
        matchNumber: index + 1,
        chosenWinner: index === 5 ? "empat" : match.homeTeam,
      })),
    },
  ]);
  const corrected = correctedFrom(six);
  const mostFailed = selectMostFailed(statistics, corrected, six);
  assert.equal(mostFailed.matchNumber, 6);
  assert.equal(mostFailed.failedPercentage, 100);
  assert.equal(mostFailed.correctWinner, "Home 6");
  assert.equal(mostFailed.homeTeam, "Home 6");
  assert.equal(mostFailed.wrongCount, 2);
});

test("result graphics keep the 7+8 split for 15 matches and fold 6 into the first image", () => {
  const fifteen = matchList(15, 14);
  const fifteenAnswers = correctedFrom(fifteen).map((row) =>
    row.matchNumber === 15
      ? {
          ...row,
          goalsHomeTeam: "11/12",
          goalsAwayTeam: "+",
          goalsHomeTeamExact: "12",
          goalsAwayTeamExact: "14",
        }
      : { ...row, goalsHomeTeam: "10", goalsAwayTeam: "8" }
  );
  const fifteenImages = buildMatchResultsFromCorrectionSee({
    quinipolo: fifteen,
    correct_answers: fifteenAnswers,
  });
  const count = (image) =>
    image.matchesByLeague.reduce((sum, group) => sum + group.matches.length, 0);
  assert.equal(count(fifteenImages.image1), 7);
  assert.equal(count(fifteenImages.image2), 8);
  assert.equal(imageHasMatches(fifteenImages.image2), true);
  const plenoGroup = fifteenImages.image2.matchesByLeague.at(-1);
  assert.equal(plenoGroup.leagueId, "PLENO_15");
  assert.equal(plenoGroup.leagueName, "PLENO AL 15");
  assert.equal(plenoGroup.matches[0].matchNumber, 15);
  assert.equal(plenoGroup.matches[0].homeScore, 12);
  assert.equal(plenoGroup.matches[0].awayScore, 14);
  assert.equal(fifteenImages.image1.matchesByLeague[0].matches[0].homeScore, 10);

  const unflagged = fifteen.map((match) => ({ ...match, isGame15: false }));
  const unflaggedImages = buildMatchResultsFromCorrectionSee({
    quinipolo: unflagged,
    correct_answers: fifteenAnswers,
  });
  assert.equal(
    unflaggedImages.image2.matchesByLeague.at(-1).matches[0].matchNumber,
    15
  );
  assert.equal(
    unflaggedImages.image2.matchesByLeague.at(-1).leagueId,
    "PLENO_15"
  );

  const six = matchList(6, 5);
  const sixAnswers = correctedFrom(six, { home: "-", away: "+" }).map((row) =>
    row.matchNumber === 6
      ? { ...row, goalsHomeTeamExact: "9", goalsAwayTeamExact: "11" }
      : row
  );
  const sixImages = buildMatchResultsFromCorrectionSee({
    quinipolo: six,
    correct_answers: sixAnswers,
  });
  assert.equal(count(sixImages.image1), 6);
  assert.equal(count(sixImages.image2), 0);
  assert.equal(imageHasMatches(sixImages.image2), false);
  const sixPleno = sixImages.image1.matchesByLeague.at(-1);
  assert.equal(sixPleno.leagueId, "PLENO_15");
  assert.equal(sixPleno.leagueName, "PLENO AL 15");
  assert.equal(sixPleno.matches[0].matchNumber, 6);
  assert.equal(sixPleno.matches[0].homeScore, 9);
  assert.equal(sixPleno.matches[0].isGame15, true);
  assert.equal(sixImages.image1.matchesByLeague[0].leagueId, "DHM");
});
