const { supabase } = require("../supabaseClient");
const {
  computeAnswerStatistics,
} = require("./computeAnswerStatistics");

/**
 * Answer statistics for a closed quinipolo.
 *
 * Cached rows live in `answer_statistics` (quinipolo_id, statistics,
 * computed_at, total_responses). `quinipolos` has no answer_statistics
 * column. The value returned here is the statistics object itself, the
 * same shape `computeAnswerStatistics` returns and the shape already
 * attached as `quinipolo.answer_statistics` on answers-see and
 * correction-see. It is not the database row.
 *
 * When no row exists, statistics are computed and inserted. Read and
 * write failures are logged. A failed write still returns the computed
 * object so the page can render. A failed read does not insert, because
 * the row may already exist.
 *
 * @param {string} quinipoloId
 * @returns {Promise<Object|null>}
 */
async function getOrComputeAnswerStatistics(quinipoloId) {
  let existing = null;
  let readFailed = false;

  try {
    const { data, error } = await supabase
      .from("answer_statistics")
      .select("statistics")
      .eq("quinipolo_id", quinipoloId)
      .maybeSingle();

    if (error) {
      readFailed = true;
      console.error("Error reading answer statistics:", {
        quinipoloId,
        error,
      });
    } else {
      existing = data;
    }
  } catch (error) {
    readFailed = true;
    console.error("Error reading answer statistics:", {
      quinipoloId,
      error,
    });
  }

  if (!readFailed && existing?.statistics) {
    return existing.statistics;
  }

  let statistics = null;
  try {
    statistics = await computeAnswerStatistics(quinipoloId);
  } catch (error) {
    console.error("Error computing answer statistics:", {
      quinipoloId,
      error,
    });
    return null;
  }

  if (!statistics) return null;
  if (readFailed) return statistics;

  try {
    const { error: writeError } = await supabase.from("answer_statistics").insert({
      quinipolo_id: quinipoloId,
      statistics,
      computed_at: statistics.computed_at,
      total_responses: statistics.total_responses,
    });

    if (writeError) {
      console.error("Error storing answer statistics:", {
        quinipoloId,
        error: writeError,
      });
    }
  } catch (error) {
    console.error("Error storing answer statistics:", {
      quinipoloId,
      error,
    });
  }

  return statistics;
}

module.exports = { getOrComputeAnswerStatistics };
