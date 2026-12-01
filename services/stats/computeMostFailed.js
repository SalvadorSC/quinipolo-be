const {
  computeAnswerStatistics,
} = require("./computeAnswerStatistics");
const { selectMostFailed } = require("./selectMostFailed");

/**
 * Compute the most failed match stats for a corrected quinipolo.
 * Uses answer statistics to find the match with the highest failure percentage.
 * Then finds the most common wrong answer for that match.
 *
 * @param {string} quinipoloId
 * @param {Array<{ matchNumber: number, chosenWinner: string, goalsHomeTeam?: string, goalsAwayTeam?: string }>} correctedAnswers
 * @param {Array} surveyItems - original quinipolo items containing homeTeam/awayTeam
 * @returns {Promise<{ matchNumber: number, failedPercentage: number, wrongCount: number, totalCount: number, homeTeam?: string, awayTeam?: string, correctWinner?: string, mostWrongWinner?: string }|null>}
 */
async function computeMostFailed(quinipoloId, correctedAnswers, surveyItems) {
  try {
    // Get or compute answer statistics
    let statistics = await computeAnswerStatistics(quinipoloId);
    
    return selectMostFailed(statistics, correctedAnswers, surveyItems);
  } catch (e) {
    console.warn("Failed computing most failed match stats:", e);
    return null;
  }
}

module.exports = { computeMostFailed };
