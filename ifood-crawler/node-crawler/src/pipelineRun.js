import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

function parseBooleanEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) {
    return fallback;
  }
  return raw.toLowerCase() === "true";
}

function getNpmCommand() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function runNpmScript(scriptName, env) {
  return new Promise((resolve) => {
    const child = spawn(`${getNpmCommand()} run ${scriptName}`, {
      cwd: process.cwd(),
      env,
      stdio: "inherit",
      shell: true,
    });

    child.on("close", (code) => {
      resolve({
        script: scriptName,
        exitCode: code ?? 1,
      });
    });
  });
}

async function safeReadJson(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function computeRateDelta(currentRates, baselineRates) {
  if (!currentRates || !baselineRates) {
    return null;
  }

  return {
    okRateDelta: Number((currentRates.okRate - baselineRates.okRate).toFixed(2)),
    antiBotRateDelta: Number((currentRates.antiBotRate - baselineRates.antiBotRate).toFixed(2)),
    missingPriceRateDelta: Number(
      (currentRates.missingPriceRate - baselineRates.missingPriceRate).toFixed(2),
    ),
  };
}

function classifyTrend(delta) {
  if (!delta) {
    return "unknown";
  }

  const okImproved = delta.okRateDelta > 0;
  const antiBotImproved = delta.antiBotRateDelta < 0;
  const missingImproved = delta.missingPriceRateDelta < 0;

  const okWorse = delta.okRateDelta < 0;
  const antiBotWorse = delta.antiBotRateDelta > 0;
  const missingWorse = delta.missingPriceRateDelta > 0;

  if (okImproved || antiBotImproved || missingImproved) {
    if (!okWorse && !antiBotWorse && !missingWorse) {
      return "improving";
    }
  }

  if (okWorse || antiBotWorse || missingWorse) {
    if (!okImproved && !antiBotImproved && !missingImproved) {
      return "degraded";
    }
  }

  if (delta.okRateDelta === 0 && delta.antiBotRateDelta === 0 && delta.missingPriceRateDelta === 0) {
    return "stable";
  }

  return "mixed";
}

async function readPreviousDegradedStreak(reportsDir) {
  const files = (await fs.readdir(reportsDir).catch(() => []))
    .filter((name) => name.startsWith("pipeline-") && name.endsWith(".json"))
    .sort();

  let streak = 0;

  for (let index = files.length - 1; index >= 0; index -= 1) {
    const filePath = path.join(reportsDir, files[index]);
    const report = await safeReadJson(filePath);
    const trend = report?.baseline?.trend;

    if (trend === "degraded") {
      streak += 1;
      continue;
    }

    break;
  }

  return streak;
}

function deriveAlertLevel({ trend, hasFailures, degradedStreak, degradedThreshold }) {
  if (trend === "degraded" && degradedStreak >= degradedThreshold) {
    return "critical";
  }

  if (trend === "degraded" || trend === "mixed") {
    return "warning";
  }

  if (hasFailures) {
    return "warning";
  }

  if (trend === "unknown") {
    return "info";
  }

  return "ok";
}

async function main() {
  const startedAt = new Date().toISOString();
  const skipCrawl = String(process.env.CRAWLER_PIPELINE_SKIP_CRAWL || "false").toLowerCase() === "true";
  const strict = String(process.env.CRAWLER_PIPELINE_STRICT || "false").toLowerCase() === "true";
  const degradedStreakThreshold = Number(
    process.env.CRAWLER_PIPELINE_DEGRADED_STREAK_THRESHOLD || 2,
  );
  const failOnCriticalAlert = parseBooleanEnv("CRAWLER_PIPELINE_FAIL_ON_CRITICAL_ALERT", false);

  const scripts = [
    ...(skipCrawl ? [] : ["crawl"]),
    "report:diagnostics",
    "report:compare",
    "report:markdown",
    "report:json",
    "quality:gate",
  ];

  const results = [];
  const env = { ...process.env };

  for (const script of scripts) {
    console.log(`[pipeline] running: ${script}`);
    const result = await runNpmScript(script, env);
    results.push(result);

    if (result.exitCode !== 0 && strict) {
      console.error(`[pipeline] stopped due to strict mode failure on ${script}`);
      break;
    }
  }

  const finishedAt = new Date().toISOString();
  const dataDir = process.env.CRAWLER_OUTPUT_DIR
    ? path.resolve(process.env.CRAWLER_OUTPUT_DIR)
    : path.resolve(process.cwd(), "data");

  const reportsDir = process.env.CRAWLER_REPORTS_DIR
    ? path.resolve(process.env.CRAWLER_REPORTS_DIR)
    : path.join(dataDir, "reports");

  const summaryFiles = (await fs.readdir(reportsDir).catch(() => []))
    .filter((name) => name.startsWith("summary-") && name.endsWith(".json"))
    .sort();

  const currentSummaryPath = path.join(reportsDir, "latest-summary.json");
  const currentSummary = await safeReadJson(currentSummaryPath);

  let baselineSummary = null;
  let baselineSummaryPath = null;

  if (summaryFiles.length >= 2) {
    baselineSummaryPath = path.join(reportsDir, summaryFiles[summaryFiles.length - 2]);
    baselineSummary = await safeReadJson(baselineSummaryPath);
  }

  const rateDelta = computeRateDelta(currentSummary?.rates || null, baselineSummary?.rates || null);
  const trend = classifyTrend(rateDelta);
  const previousDegradedStreak = await readPreviousDegradedStreak(reportsDir);
  const degradedStreak = trend === "degraded" ? previousDegradedStreak + 1 : 0;

  const hasFailures = results.some((r) => r.exitCode !== 0);
  const alertLevel = deriveAlertLevel({
    trend,
    hasFailures,
    degradedStreak,
    degradedThreshold: degradedStreakThreshold,
  });

  const summary = {
    startedAt,
    finishedAt,
    strict,
    skipCrawl,
    steps: results,
    hasFailures,
    alert: {
      level: alertLevel,
      degradedStreak,
      degradedStreakThreshold,
      failOnCriticalAlert,
    },
    baseline: {
      currentSummaryPath,
      baselineSummaryPath,
      currentRates: currentSummary?.rates || null,
      baselineRates: baselineSummary?.rates || null,
      rateDelta,
      trend,
    },
  };

  await fs.mkdir(reportsDir, { recursive: true });
  const timestamp = finishedAt.replace(/[:.]/g, "-");
  const historyPath = path.join(reportsDir, `pipeline-${timestamp}.json`);
  const latestPath = path.join(reportsDir, "latest-pipeline.json");
  await Promise.all([
    fs.writeFile(historyPath, JSON.stringify(summary, null, 2), "utf8"),
    fs.writeFile(latestPath, JSON.stringify(summary, null, 2), "utf8"),
  ]);

  console.log("[pipeline] history:", historyPath);
  console.log("[pipeline] latest:", latestPath);

  if (alertLevel === "critical" && failOnCriticalAlert) {
    process.exitCode = 3;
    return;
  }

  if (summary.hasFailures) {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error("[pipeline] fatal error:", error);
  process.exitCode = 1;
});
