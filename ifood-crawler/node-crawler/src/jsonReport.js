import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function percent(part, total) {
  if (!total) {
    return 0;
  }
  return Number(((part / total) * 100).toFixed(2));
}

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

function topCounts(rows, keySelector, topN = 10) {
  const map = new Map();
  for (const row of rows) {
    const key = keySelector(row) || "unknown";
    map.set(key, (map.get(key) || 0) + 1);
  }

  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([name, count]) => ({ name, count }));
}

async function safeReadJson(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function topEvidenceCounts(rows, keySelector, topN = 10) {
  const map = new Map();

  for (const row of rows) {
    const key = keySelector(row) || "unknown";
    const current = map.get(key) || { records: 0, networkEvidence: 0 };
    current.records += 1;
    current.networkEvidence += Number(row.networkEvidenceCount || 0);
    map.set(key, current);
  }

  return [...map.entries()]
    .sort((a, b) => b[1].networkEvidence - a[1].networkEvidence)
    .slice(0, topN)
    .map(([name, value]) => ({
      name,
      records: value.records,
      networkEvidence: value.networkEvidence,
      avgNetworkEvidencePerRecord: Number((value.networkEvidence / value.records).toFixed(2)),
    }));
}

async function enrichRowsWithDiagnostics(rows) {
  const enriched = [];

  for (const row of rows) {
    const diagnostics = row.diagnosticsPath ? await safeReadJson(row.diagnosticsPath) : null;
    const networkEvidenceCount = Number(diagnostics?.networkEvidenceCount || 0);

    enriched.push({
      ...row,
      networkEvidenceCount,
      hasNetworkEvidence: networkEvidenceCount > 0,
    });
  }

  return enriched;
}

async function main() {
  const dataDir = process.env.CRAWLER_OUTPUT_DIR
    ? path.resolve(process.env.CRAWLER_OUTPUT_DIR)
    : path.resolve(process.cwd(), "data");

  const reportsDir = process.env.CRAWLER_REPORTS_DIR
    ? path.resolve(process.env.CRAWLER_REPORTS_DIR)
    : path.join(dataDir, "reports");

  const latestPath = process.env.CRAWLER_REPORT_INPUT
    ? path.resolve(process.env.CRAWLER_REPORT_INPUT)
    : path.join(dataDir, "latest.json");

  const raw = await fs.readFile(latestPath, "utf8");
  const rows = JSON.parse(raw);

  if (!Array.isArray(rows)) {
    throw new Error("Latest report input is not an array");
  }

  const rowsWithDiagnostics = await enrichRowsWithDiagnostics(rows);

  const summary = summarize(rows);
  const rates = {
    okRate: percent(summary.ok, summary.total),
    antiBotRate: percent(summary.antiBotBlock, summary.total),
    missingPriceRate: percent(summary.missingRequiredPrice, summary.total),
  };

  const networkEvidenceSummary = {
    totalRecordsWithNetworkEvidence: rowsWithDiagnostics.filter((r) => r.hasNetworkEvidence).length,
    totalNetworkEvidenceCount: rowsWithDiagnostics.reduce(
      (acc, row) => acc + Number(row.networkEvidenceCount || 0),
      0,
    ),
  };

  const report = {
    generatedAt: new Date().toISOString(),
    inputFile: latestPath,
    summary,
    rates,
    networkEvidenceSummary,
    topErrorTypes: topCounts(rows, (r) => r.errorType || "none"),
    topStores: topCounts(rows, (r) => r.storeSlug || "unknown"),
    topCities: topCounts(rows, (r) => r.cityState || "unknown"),
    topStoresByNetworkEvidence: topEvidenceCounts(
      rowsWithDiagnostics,
      (r) => r.storeSlug || "unknown",
    ),
    topCitiesByNetworkEvidence: topEvidenceCounts(
      rowsWithDiagnostics,
      (r) => r.cityState || "unknown",
    ),
  };

  await fs.mkdir(reportsDir, { recursive: true });
  const timestamp = report.generatedAt.replace(/[:.]/g, "-");
  const reportPath = path.join(reportsDir, `summary-${timestamp}.json`);
  const latestSummaryPath = path.join(reportsDir, "latest-summary.json");

  await Promise.all([
    fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8"),
    fs.writeFile(latestSummaryPath, JSON.stringify(report, null, 2), "utf8"),
  ]);

  console.log("[report-json] report:", reportPath);
  console.log("[report-json] latest:", latestSummaryPath);
}

main().catch((error) => {
  console.error("[report-json] fatal error:", error);
  process.exitCode = 1;
});
