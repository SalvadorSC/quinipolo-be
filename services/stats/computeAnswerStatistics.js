const supabase = require("../supabaseClient").supabase;
const { buildAnswerStatistics } = require("./buildAnswerStatistics");

/**
 * Computes answer statistics for a quinipolo
 * @param {string} quinipoloId - The ID of the quinipolo
 * @returns {Promise<Object|null>} Statistics object or null if no answers
 */
async function computeAnswerStatistics(quinipoloId) {
  try {
    // 1. Get all answers for this quinipolo
    const { data: allAnswers, error: answersError } = await supabase
      .from("answers")
      .select("answers")
      .eq("quinipolo_id", quinipoloId);

    if (answersError) {
      console.error("Error fetching answers for statistics:", answersError);
      return null;
    }

    // 2. Get quinipolo to get match details
    const { data: quinipolo, error: quinipoloError } = await supabase
      .from("quinipolos")
      .select("quinipolo")
      .eq("id", quinipoloId)
      .single();

    if (quinipoloError || !quinipolo) {
      console.error("Error fetching quinipolo for statistics:", quinipoloError);
      return null;
    }

    return buildAnswerStatistics(quinipolo.quinipolo, allAnswers);
  } catch (error) {
    console.error("Error computing answer statistics:", error);
    return null;
  }
}

module.exports = { computeAnswerStatistics };

