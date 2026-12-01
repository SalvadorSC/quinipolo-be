const {
  plenoMatchNumberForScoring,
} = require("../../services/quinipoloMatches");

/**
 * Transforms correction-see (quinipolo + correct_answers) into matchesByLeague format.
 * Splits into two parts: first 7 matches (image1), then the rest (image2).
 * A 15-match quinipolo is still 7 + 8. A shorter jornada leaves image2 empty
 * when every match fits in the first image. The Pleno section keeps the
 * "PLENO AL 15" label; that is the name of the bet, including when it is
 * not match 15.
 */

const LEAGUE_NAMES = {
  DHM: "División de Honor Masculina",
  DHF: "División de Honor Femenina",
  PDM: "Primera División Masculina",
  PDF: "Primera División Femenina",
  SDM: "Segunda División Masculina",
  CL: "Champions League",
  CLF: "Liga de Campeones Femenina",
  PLENO_15: "PLENO AL 15",
};
const IMAGE1_MATCH_COUNT = 7;
const IMAGE2_MATCH_COUNT = 8;

function buildMatchFromItem(item, answer, matchNumber, isPleno) {
  const cancelled = answer?.cancelled;
  const isGame15 = isPleno;
  const hasExact =
    isGame15 &&
    answer?.goalsHomeTeamExact != null &&
    answer?.goalsAwayTeamExact != null &&
    answer.goalsHomeTeamExact !== "" &&
    answer.goalsAwayTeamExact !== "";
  const homeScore = cancelled
    ? null
    : hasExact
      ? parseInt(String(answer.goalsHomeTeamExact), 10)
      : answer?.goalsHomeTeam
        ? parseInt(answer.goalsHomeTeam, 10)
        : null;
  const awayScore = cancelled
    ? null
    : hasExact
      ? parseInt(String(answer.goalsAwayTeamExact), 10)
      : answer?.goalsAwayTeam
        ? parseInt(answer.goalsAwayTeam, 10)
        : null;
  const regularHome =
    answer?.regularGoalsHomeTeam != null
      ? parseInt(String(answer.regularGoalsHomeTeam), 10)
      : null;
  const regularAway =
    answer?.regularGoalsAwayTeam != null
      ? parseInt(String(answer.regularGoalsAwayTeam), 10)
      : null;
  const hasTie =
    !cancelled &&
    !isNaN(regularHome) &&
    !isNaN(regularAway) &&
    regularHome === regularAway &&
    !isNaN(homeScore) &&
    !isNaN(awayScore) &&
    (homeScore !== regularHome || awayScore !== regularAway);

  return {
    matchNumber,
    homeTeam: item.homeTeam,
    awayTeam: item.awayTeam,
    homeScore: isNaN(homeScore) ? null : homeScore,
    awayScore: isNaN(awayScore) ? null : awayScore,
    regularGoalsHomeTeam: hasTie ? regularHome : null,
    regularGoalsAwayTeam: hasTie ? regularAway : null,
    status: cancelled ? "postponed" : "completed",
    statusLabel: cancelled ? "APLAZADO" : undefined,
    isGame15: item.isGame15 || false,
    homeTeamLogoUrl: item.homeTeamLogoUrl ?? null,
    awayTeamLogoUrl: item.awayTeamLogoUrl ?? null,
  };
}

/**
 * Groups consecutive matches from the same league, preserving original order.
 * This ensures the graphic matches the quinipolo order (including user reordering).
 * E.g. [DHF, PDM, PDF, PDM] stays as 4 groups in that order, not merged by league.
 */
function groupByLeague(matches) {
  const groups = [];
  let current = null;
  for (const m of matches) {
    const leagueId = m.leagueId;
    const leagueSubLabel =
      leagueId === "PLENO_15" ? (m.leagueSubLabel ?? null) : null;
    if (current && current.leagueId === leagueId) {
      current.matches.push(m);
    } else {
      current = {
        leagueId,
        leagueName: m.leagueName,
        leagueSubLabel,
        matches: [m],
      };
      groups.push(current);
    }
  }
  return groups;
}

/**
 * @param {Object} correctionSee - { quinipolo: [...], correct_answers: [...] }
 * @returns {{ image1: Object, image2: Object }}
 */
function buildMatchResultsFromCorrectionSee(correctionSee, matchday = "J16") {
  const quinipolo = correctionSee.quinipolo || [];
  const correctAnswers = correctionSee.correct_answers || [];
  const answerMap = new Map(correctAnswers.map((a) => [a.matchNumber, a]));

  const plenoMatchNumber = plenoMatchNumberForScoring(quinipolo);
  const allMatches = quinipolo.map((item, i) => {
    const matchNumber = i + 1;
    const answer = answerMap.get(matchNumber);
    const isPleno = matchNumber === plenoMatchNumber;
    const leagueId = isPleno ? "PLENO_15" : item.leagueId;
    const leagueName = isPleno
      ? LEAGUE_NAMES.PLENO_15
      : LEAGUE_NAMES[item.leagueId] || item.leagueId;
    const m = buildMatchFromItem(item, answer, matchNumber, isPleno);
    m.leagueId = leagueId;
    m.leagueName = leagueName;
    m.leagueSubLabel = isPleno ? item.leagueId : null;
    return m;
  });

  const part1 = allMatches.slice(0, IMAGE1_MATCH_COUNT);
  const part2 = allMatches.slice(
    IMAGE1_MATCH_COUNT,
    IMAGE1_MATCH_COUNT + IMAGE2_MATCH_COUNT,
  );

  const basePayload = { matchday };

  return {
    image1: { ...basePayload, matchesByLeague: groupByLeague(part1) },
    image2: { ...basePayload, matchesByLeague: groupByLeague(part2) },
  };
}

function imageHasMatches(image) {
  return (image?.matchesByLeague || []).some(
    (group) => (group.matches || []).length > 0
  );
}

module.exports = {
  buildMatchResultsFromCorrectionSee,
  imageHasMatches,
  LEAGUE_NAMES,
};
