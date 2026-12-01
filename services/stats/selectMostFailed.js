/**
 * Pick the match with the highest winner-miss rate from precomputed
 * answer statistics. Goal bands are not part of the miss rate, matching
 * the previous most-failed result for match 15.
 *
 * @param {Object|null} statistics
 * @param {Array} correctedAnswers
 * @param {Array} surveyItems
 */
function selectMostFailed(statistics, correctedAnswers, surveyItems) {
  if (!statistics || !statistics.matches || statistics.matches.length === 0) {
    return null;
  }

  const correctedByMatch = new Map(
    (correctedAnswers || []).map((c) => [c.matchNumber, c])
  );

  const totalResponses = statistics.total_responses;
  if (totalResponses === 0) return null;

  let mostFailedMatch = null;
  let highestFailurePercentage = 0;

  for (const matchStat of statistics.matches) {
    const matchNumber = matchStat.matchNumber;
    const correctAnswer = correctedByMatch.get(matchNumber);
    if (!correctAnswer) continue;

    const correctWinner = correctAnswer.chosenWinner;

    let correctCount = 0;
    if (correctWinner === matchStat.homeTeam) {
      correctCount = matchStat.statistics.homeTeam.count;
    } else if (correctWinner === matchStat.awayTeam) {
      correctCount = matchStat.statistics.awayTeam.count;
    } else if (correctWinner === "empat") {
      correctCount = matchStat.statistics.empat.count;
    }

    const wrongCount = totalResponses - correctCount;
    const failurePercentage =
      totalResponses > 0 ? (wrongCount / totalResponses) * 100 : 0;

    if (failurePercentage > highestFailurePercentage) {
      highestFailurePercentage = failurePercentage;
      mostFailedMatch = {
        matchNumber,
        matchStat,
        correctWinner,
        wrongCount,
        totalCount: totalResponses,
        failurePercentage,
      };
    }
  }

  if (!mostFailedMatch) return null;

  const { matchStat, correctWinner } = mostFailedMatch;
  let mostWrongWinner = null;
  let mostWrongCount = 0;

  if (
    correctWinner !== matchStat.homeTeam &&
    matchStat.statistics.homeTeam.count > mostWrongCount
  ) {
    mostWrongCount = matchStat.statistics.homeTeam.count;
    mostWrongWinner = matchStat.homeTeam;
  }
  if (
    correctWinner !== matchStat.awayTeam &&
    matchStat.statistics.awayTeam.count > mostWrongCount
  ) {
    mostWrongCount = matchStat.statistics.awayTeam.count;
    mostWrongWinner = matchStat.awayTeam;
  }
  if (
    correctWinner !== "empat" &&
    matchStat.statistics.empat.count > mostWrongCount
  ) {
    mostWrongCount = matchStat.statistics.empat.count;
    mostWrongWinner = "empat";
  }

  const item = Array.isArray(surveyItems)
    ? surveyItems[mostFailedMatch.matchNumber - 1] || {}
    : {};
  const homeTeam =
    (item.homeTeam || matchStat.homeTeam || "").split("__")[0] || undefined;
  const awayTeam =
    (item.awayTeam || matchStat.awayTeam || "").split("__")[0] || undefined;

  return {
    matchNumber: mostFailedMatch.matchNumber,
    failedPercentage: Number(highestFailurePercentage.toFixed(1)),
    wrongCount: mostFailedMatch.wrongCount,
    totalCount: mostFailedMatch.totalCount,
    homeTeam,
    awayTeam,
    correctWinner,
    mostWrongWinner: mostWrongWinner || undefined,
  };
}

module.exports = { selectMostFailed };
