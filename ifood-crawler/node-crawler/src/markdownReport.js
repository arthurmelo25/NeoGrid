import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function summarize(rows) {
  const summary = {
    total: rows.length,
    ok: 0,
    missingRequiredPrice: 0,
    pageError: 0,
    antiBotBlock: 0,
    withDiagnostics: 0,
  };

  for (const row of rows) {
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

function diff(current, previous) {
  const result = {};
  for (const key of Object.keys(current)) {
    result[key] = current[key] - (previous[key] || 0);
  }
  return result;
}

function toTable(headers, rows) {
  const header = `| ${headers.join(" | ")} |`;
  const separator = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${row.join(" | ")} |`).join("\n");
  return `${header}\n${separator}\n${body}`;
}

function topCounts(rows, keySelector, topN = 10) {
  const map = new Map();
  for (const row of rows) {
    const key = keySelector(row) || "unknown";
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN);
}

async function readRun(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid run format: ${filePath}`);
  }
  return parsed;
}

function buildMarkdown(params) {
  const {
    generatedAt,
    currentFile,
    previousFile,
    currentSummary,
    previousSummary,
    summaryDelta,
    errorTop,
    storeTop,
    currentRates,
    previousRates,
  } = params;

  const summaryTable = toTable(
    ["Metric", "Previous", "Current", "Delta"],
    Object.keys(currentSummary).map((key) => [
      key,
      String(previousSummary[key] ?? 0),
      String(currentSummary[key] ?? 0),
      String(summaryDelta[key] ?? 0),
    ]),
  );

  const ratesTable = toTable(
    ["Rate", "Previous", "Current"],
    [
      ["okRate", `${previousRates.okRate}%`, `${currentRates.okRate}%`],
      ["antiBotRate", `${previousRates.antiBotRate}%`, `${currentRates.antiBotRate}%`],
      ["missingPriceRate", `${previousRates.missingPriceRate}%`, `${currentRates.missingPriceRate}%`],
    ],
  );

  const errorsTable = toTable(
    ["errorType", "count"],
    errorTop.length > 0 ? errorTop.map(([name, count]) => [String(name), String(count)]) : [["none", "0"]],
  );

  const storesTable = toTable(
    ["storeSlug", "count"],
    storeTop.length > 0 ? storeTop.map(([name, count]) => [String(name), String(count)]) : [["none", "0"]],
  );

  return [
    "# Crawler Run Report",
    "",
    `Generated at: ${generatedAt}`,
    `Current run: ${currentFile}`,
    `Previous run: ${previousFile}`,
    "",
    "## Summary",
    "",
    summaryTable,
    "",
    "## Rates",
    "",
    ratesTable,
    "",
    "## Top Error Types (Current)",
    "",
    errorsTable,
    "",
    "## Top Stores (Current)",
    "",
    storesTable,
    "",
  ].join("\n");
}

async function main() {
  const dataDir = process.env.CRAWLER_OUTPUT_DIR
    ? path.resolve(process.env.CRAWLER_OUTPUT_DIR)
    : path.resolve(process.cwd(), "data");

  const reportsDir = process.env.CRAWLER_REPORTS_DIR
    ? path.resolve(process.env.CRAWLER_REPORTS_DIR)
    : path.join(dataDir, "reports");

  const files = (await fs.readdir(dataDir))
    .filter((name) => name.startsWith("crawl-") && name.endsWith(".json"))
    .sort();

  if (files.length < 2) {
    throw new Error("Need at least 2 crawl-*.json files to generate markdown comparison report");
  }

  const previousFile = path.join(dataDir, files[files.length - 2]);
  const currentFile = path.join(dataDir, files[files.length - 1]);

  const [previousRun, currentRun] = await Promise.all([readRun(previousFile), readRun(currentFile)]);

  const previousSummary = summarize(previousRun);
  const currentSummary = summarize(currentRun);
  const summaryDelta = diff(currentSummary, previousSummary);

  const previousRates = {
    okRate: percent(previousSummary.ok, previousSummary.total),
    antiBotRate: percent(previousSummary.antiBotBlock, previousSummary.total),
    missingPriceRate: percent(previousSummary.missingRequiredPrice, previousSummary.total),
  };

  const currentRates = {
    okRate: percent(currentSummary.ok, currentSummary.total),
    antiBotRate: percent(currentSummary.antiBotBlock, currentSummary.total),
    missingPriceRate: percent(currentSummary.missingRequiredPrice, currentSummary.total),
  };

  const errorTop = topCounts(currentRun, (row) => row.errorType || "none");
  const storeTop = topCounts(currentRun, (row) => row.storeSlug || "unknown");

  const generatedAt = new Date().toISOString();
  const markdown = buildMarkdown({
    generatedAt,
    currentFile,
    previousFile,
    currentSummary,
    previousSummary,
    summaryDelta,
    errorTop,
    storeTop,
    currentRates,
    previousRates,
  });

  await fs.mkdir(reportsDir, { recursive: true });

  const timestamp = generatedAt.replace(/[:.]/g, "-");
  const reportPath = path.join(reportsDir, `report-${timestamp}.md`);
  const latestPath = path.join(reportsDir, "latest-report.md");

  await Promise.all([
    fs.writeFile(reportPath, markdown, "utf8"),
    fs.writeFile(latestPath, markdown, "utf8"),
  ]);

  console.log("[report-markdown] report:", reportPath);
  console.log("[report-markdown] latest:", latestPath);
}

main().catch((error) => {
  console.error("[report-markdown] fatal error:", error);
  process.exitCode = 1;
});
