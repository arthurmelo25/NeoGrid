import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

function parseDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "invalid-url";
  }
}

function increment(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

async function main() {
  const inputPath =
    process.env.CRAWLER_REPORT_INPUT ||
    path.resolve(process.cwd(), "data", "latest.json");

  const raw = await fs.readFile(inputPath, "utf8");
  const data = JSON.parse(raw);

  if (!Array.isArray(data)) {
    throw new Error("Input file must be an array of crawl records");
  }

  const byErrorType = new Map();
  const byDomain = new Map();
  let withDiagnostics = 0;

  for (const row of data) {
    increment(byErrorType, row.errorType || "none");
    increment(byDomain, parseDomain(row.url));
    if (row.diagnosticsPath) {
      withDiagnostics += 1;
    }
  }

  const topDomains = [...byDomain.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const topErrors = [...byErrorType.entries()].sort((a, b) => b[1] - a[1]);

  console.log("[diagnostics-report] input:", inputPath);
  console.log("[diagnostics-report] total records:", data.length);
  console.log("[diagnostics-report] records with diagnostics:", withDiagnostics);
  console.log("[diagnostics-report] error types:", Object.fromEntries(topErrors));
  console.log("[diagnostics-report] top domains:", Object.fromEntries(topDomains));
}

main().catch((error) => {
  console.error("[diagnostics-report] fatal error:", error);
  process.exitCode = 1;
});
