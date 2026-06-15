import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function percent(part, total) {
  if (!total) {
    return 0;
  }
  return (part / total) * 100;
}

function summarize(rows) {
  const summary = {
    total: rows.length,
    ok: 0,
    antiBotBlock: 0,
    pageError: 0,
    missingRequiredPrice: 0,
  };

  for (const row of rows) {
    if (row.status === "ok") {
      summary.ok += 1;
    } else if (row.status === "page_error") {
      summary.pageError += 1;
    } else if (row.status === "missing_required_price") {
      summary.missingRequiredPrice += 1;
    }

    if (row.errorType === "anti_bot_block") {
      summary.antiBotBlock += 1;
    }
  }

  return summary;
}

async function main() {
  const inputPath =
    process.env.CRAWLER_GATE_INPUT ||
    path.resolve(process.cwd(), "data", "latest.json");

  const minOkRate = Number(process.env.CRAWLER_GATE_MIN_OK_RATE || 5);
  const maxAntiBotRate = Number(process.env.CRAWLER_GATE_MAX_ANTI_BOT_RATE || 90);
  const maxMissingPriceRate = Number(process.env.CRAWLER_GATE_MAX_MISSING_PRICE_RATE || 30);

  const raw = await fs.readFile(inputPath, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Gate input must be an array of crawl records");
  }

  const summary = summarize(parsed);
  const okRate = percent(summary.ok, summary.total);
  const antiBotRate = percent(summary.antiBotBlock, summary.total);
  const missingPriceRate = percent(summary.missingRequiredPrice, summary.total);

  const failedChecks = [];

  if (okRate < minOkRate) {
    failedChecks.push(`okRate ${okRate.toFixed(2)} < minOkRate ${minOkRate.toFixed(2)}`);
  }

  if (antiBotRate > maxAntiBotRate) {
    failedChecks.push(
      `antiBotRate ${antiBotRate.toFixed(2)} > maxAntiBotRate ${maxAntiBotRate.toFixed(2)}`,
    );
  }

  if (missingPriceRate > maxMissingPriceRate) {
    failedChecks.push(
      `missingPriceRate ${missingPriceRate.toFixed(2)} > maxMissingPriceRate ${maxMissingPriceRate.toFixed(2)}`,
    );
  }

  console.log("[quality-gate] input:", inputPath);
  console.log("[quality-gate] summary:", summary);
  console.log("[quality-gate] rates:", {
    okRate: Number(okRate.toFixed(2)),
    antiBotRate: Number(antiBotRate.toFixed(2)),
    missingPriceRate: Number(missingPriceRate.toFixed(2)),
  });

  if (failedChecks.length > 0) {
    console.error("[quality-gate] FAILED:");
    for (const check of failedChecks) {
      console.error("-", check);
    }
    process.exitCode = 2;
    return;
  }

  console.log("[quality-gate] PASSED");
}

main().catch((error) => {
  console.error("[quality-gate] fatal error:", error);
  process.exitCode = 1;
});
