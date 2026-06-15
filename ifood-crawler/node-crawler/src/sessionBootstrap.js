import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import process from "node:process";
import { chromium } from "playwright";

async function askEnter(promptText) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    await rl.question(promptText);
  } finally {
    rl.close();
  }
}

async function main() {
  const outputPath =
    process.env.CRAWLER_STORAGE_STATE_OUTPUT ||
    path.resolve(process.cwd(), "data", "storage-state.json");

  const initialUrl = process.env.CRAWLER_BOOTSTRAP_URL || "https://www.ifood.com.br/";

  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });

  const page = await context.newPage();
  await page.goto(initialUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

  console.log("[session-bootstrap] complete login/challenge manually in opened browser window.");
  console.log("[session-bootstrap] when finished, return here and press ENTER to save storage state.");
  await askEnter("Press ENTER to continue...");

  await context.storageState({ path: outputPath });
  await browser.close();

  console.log("[session-bootstrap] storage state saved at:", outputPath);
  console.log("[session-bootstrap] use env CRAWLER_STORAGE_STATE_FILE with this path in crawl runs.");
}

main().catch((error) => {
  console.error("[session-bootstrap] fatal error:", error);
  process.exitCode = 1;
});
