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

function chunk(items, chunkSize) {
  const chunks = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

async function main() {
  const batchSize = Number(process.env.CRAWLER_BATCH_SIZE || 50);
  const maxBatches = Number(process.env.CRAWLER_MAX_BATCHES || 0);

  console.log("[crawl-batches] loading urls from:", config.inputFile);
  const urls = await loadUrlsFromFile(config.inputFile);
  console.log(`[crawl-batches] URLs loaded: ${urls.length}`);

  const batches = chunk(urls, Math.max(1, batchSize));
  const targetBatches = maxBatches > 0 ? Math.min(maxBatches, batches.length) : batches.length;
  const allResults = [];
  const startedAt = Date.now();

  for (let batchIndex = 0; batchIndex < targetBatches; batchIndex += 1) {
    const batchUrls = batches[batchIndex];
    console.log(
      `[crawl-batches] batch ${batchIndex + 1}/${targetBatches} (size=${batchUrls.length}) started`,
    );

    const batchStartedAt = Date.now();
    const batchResults = await crawlUrls(batchUrls, config);
    const batchElapsedMs = Date.now() - batchStartedAt;

    allResults.push(...batchResults);
    const checkpointSummary = summarize(allResults);
    await persistRunOutput(config.outputDir, allResults);

    console.log(
      `[crawl-batches] batch ${batchIndex + 1}/${targetBatches} finished in ${batchElapsedMs}ms`,
    );
    console.log("[crawl-batches] checkpoint summary:", checkpointSummary);
  }

  const elapsedMs = Date.now() - startedAt;
  const writtenFiles = await persistRunOutput(config.outputDir, allResults);
  const summary = summarize(allResults);

  console.log("[crawl-batches] finished");
  console.log("[crawl-batches] summary:", summary);
  console.log("[crawl-batches] elapsedMs:", elapsedMs);
  console.log("[crawl-batches] outputs:", writtenFiles);
}

main().catch((error) => {
  console.error("[crawl-batches] fatal error:", error);
  process.exitCode = 1;
});
