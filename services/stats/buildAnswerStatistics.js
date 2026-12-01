const {
  plenoMatchNumberForScoring,
} = require("../quinipoloMatches");

/**
 * Pure answer-statistics builder.
 * One entry per stored match. Goal-band counts sit on the Pleno match,
 * which is match 15 for a 15-match quinipolo.
 *
 * @param {Array} matches survey items (homeTeam / awayTeam / isGame15)
 * @param {Array<{ answers?: Array }>} allAnswers
 * @param {string} [computedAt]
 * @returns {Object|null}
 */
function buildAnswerStatistics(
  matches,
  allAnswers,
  computedAt = new Date().toISOString()
) {
  const totalResponses = allAnswers?.length || 0;
  if (totalResponses === 0) return null;

  const list = Array.isArray(matches) ? matches : [];
  const plenoMatchNumber = plenoMatchNumberForScoring(list);
  const statistics = {
    computed_at: computedAt,
    total_responses: totalResponses,
    matches: [],
  };

  const matchCount = list.length > 0 ? list.length : 0;
  for (let matchNum = 1; matchNum <= matchCount; matchNum++) {
    const match = list[matchNum - 1];
    if (!match) continue;

    const matchStats = {
      matchNumber: matchNum,
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      statistics: {
        homeTeam: { count: 0, percentage: 0 },
        awayTeam: { count: 0, percentage: 0 },
        empat: { count: 0, percentage: 0 },
      },
    };

    allAnswers.forEach((answerDoc) => {
      if (!answerDoc.answers || !Array.isArray(answerDoc.answers)) return;
      const answer = answerDoc.answers.find((a) => a.matchNumber === matchNum);
      if (!answer || !answer.chosenWinner) return;

      const winner = answer.chosenWinner;
      if (winner === match.homeTeam) {
        matchStats.statistics.homeTeam.count++;
      } else if (winner === match.awayTeam) {
        matchStats.statistics.awayTeam.count++;
      } else if (winner === "empat") {
        matchStats.statistics.empat.count++;
      }
    });

    Object.keys(matchStats.statistics).forEach((key) => {
      const count = matchStats.statistics[key].count;
      matchStats.statistics[key].percentage =
        totalResponses > 0
          ? Math.round((count / totalResponses) * 10000) / 100
          : 0;
    });

    if (matchNum === plenoMatchNumber) {
      matchStats.statistics.goals = {
        homeTeam: {
          "-": { count: 0, percentage: 0 },
          "11/12": { count: 0, percentage: 0 },
          "+": { count: 0, percentage: 0 },
        },
        awayTeam: {
          "-": { count: 0, percentage: 0 },
          "11/12": { count: 0, percentage: 0 },
          "+": { count: 0, percentage: 0 },
        },
      };

      allAnswers.forEach((answerDoc) => {
        if (!answerDoc.answers || !Array.isArray(answerDoc.answers)) return;
        const answer = answerDoc.answers.find(
          (a) => a.matchNumber === plenoMatchNumber
        );
        if (!answer) return;

        if (answer.goalsHomeTeam) {
          const goalKey = answer.goalsHomeTeam;
          if (matchStats.statistics.goals.homeTeam[goalKey]) {
            matchStats.statistics.goals.homeTeam[goalKey].count++;
          }
        }
        if (answer.goalsAwayTeam) {
          const goalKey = answer.goalsAwayTeam;
          if (matchStats.statistics.goals.awayTeam[goalKey]) {
            matchStats.statistics.goals.awayTeam[goalKey].count++;
          }
        }
      });

      Object.keys(matchStats.statistics.goals).forEach((team) => {
        Object.keys(matchStats.statistics.goals[team]).forEach((goalKey) => {
          const count = matchStats.statistics.goals[team][goalKey].count;
          matchStats.statistics.goals[team][goalKey].percentage =
            totalResponses > 0
              ? Math.round((count / totalResponses) * 10000) / 100
              : 0;
        });
      });
    }

    statistics.matches.push(matchStats);
  }

  return statistics;
}

module.exports = { buildAnswerStatistics };
