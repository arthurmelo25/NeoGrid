import process from "node:process";
import { config } from "./config.js";
import { crawlUrls } from "./crawler.js";
import { persistRunOutput } from "./output.js";
import { loadUrlsFromFile } from "./urlLoader.js";

function summarize(results) {
  const summary = {
    total: results.length,
    ok: 0,
    missingRequiredPrice: 0,
    pageError: 0,
    antiBotBlock: 0,
  };

  for (const result of results) {
    if (result.status === "ok") {
      summary.ok += 1;
    } else if (result.status === "missing_required_price") {
      summary.missingRequiredPrice += 1;
    } else if (result.status === "page_error") {
      summary.pageError += 1;
    }

    if (result.errorType === "anti_bot_block") {
      summary.antiBotBlock += 1;
    }
  }

  return summary;
}

async function main() {
  console.log("[crawler] loading urls from:", config.inputFile);
  const urls = await loadUrlsFromFile(config.inputFile);
  console.log(`[crawler] URLs loaded: ${urls.length}`);

  const startedAt = Date.now();
  const results = await crawlUrls(urls, config);
  const elapsedMs = Date.now() - startedAt;

  const writtenFiles = await persistRunOutput(config.outputDir, results);
  const summary = summarize(results);

  console.log("[crawler] finished");
  console.log("[crawler] summary:", summary);
  console.log("[crawler] elapsedMs:", elapsedMs);
  console.log("[crawler] outputs:", writtenFiles);
}

main().catch((error) => {
  console.error("[crawler] fatal error:", error);
  process.exitCode = 1;
});
