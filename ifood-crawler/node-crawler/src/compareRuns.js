import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function summarize(records) {
  const summary = {
    total: records.length,
    ok: 0,
    missingRequiredPrice: 0,
    pageError: 0,
    antiBotBlock: 0,
    withDiagnostics: 0,
  };

  for (const row of records) {
    if (row.status === "ok") {
      summary.ok += 1;
    } else if (row.status === "missing_required_price") {
      summary.missingRequiredPrice += 1;
    } else if (row.status === "page_error") {
      summary.pageError += 1;
    }

    if (row.errorType === "anti_bot_block") {
      summary.antiBotBlock += 1;
    }

    if (row.diagnosticsPath) {
      summary.withDiagnostics += 1;
    }
  }

  return summary;
}

function percent(part, total) {
  if (!total) {
    return 0;
  }
  return Number(((part / total) * 100).toFixed(2));
}

async function readRun(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Run file is not an array: ${filePath}`);
  }
  return parsed;
}

function diff(current, previous) {
  const keys = Object.keys(current);
  const result = {};
  for (const key of keys) {
    result[key] = current[key] - (previous[key] || 0);
  }
  return result;
}

async function main() {
  const dataDir = process.env.CRAWLER_OUTPUT_DIR
    ? path.resolve(process.env.CRAWLER_OUTPUT_DIR)
    : path.resolve(process.cwd(), "data");

  const allFiles = await fs.readdir(dataDir);
  const runFiles = allFiles
    .filter((name) => name.startsWith("crawl-") && name.endsWith(".json"))
    .sort();

  if (runFiles.length < 2) {
    throw new Error("Need at least 2 crawl-*.json files to compare runs");
  }

  const previousFile = path.join(dataDir, runFiles[runFiles.length - 2]);
  const currentFile = path.join(dataDir, runFiles[runFiles.length - 1]);

  const [previousRun, currentRun] = await Promise.all([readRun(previousFile), readRun(currentFile)]);

  const previousSummary = summarize(previousRun);
  const currentSummary = summarize(currentRun);
  const delta = diff(currentSummary, previousSummary);

  console.log("[compare-runs] previous:", previousFile);
  console.log("[compare-runs] current:", currentFile);
  console.log("[compare-runs] previousSummary:", previousSummary);
  console.log("[compare-runs] currentSummary:", currentSummary);
  console.log("[compare-runs] delta:", delta);
  console.log(
    "[compare-runs] rates:",
    {
      currentOkRate: percent(currentSummary.ok, currentSummary.total),
      currentAntiBotRate: percent(currentSummary.antiBotBlock, currentSummary.total),
      previousOkRate: percent(previousSummary.ok, previousSummary.total),
      previousAntiBotRate: percent(previousSummary.antiBotBlock, previousSummary.total),
    },
  );
}

main().catch((error) => {
  console.error("[compare-runs] fatal error:", error);
  process.exitCode = 1;
});
