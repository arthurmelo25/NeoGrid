import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const currentFilePath = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(currentFilePath), "..");

function parseBooleanEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) {
    return fallback;
  }
  return raw.toLowerCase() === "true";
}

function parseOptionalPath(name) {
  const raw = process.env[name];
  if (!raw || !raw.trim()) {
    return null;
  }
  return path.resolve(raw);
}

export const config = {
  inputFile: process.env.CRAWLER_INPUT_FILE || path.resolve(rootDir, "..", "..", "Teste.md"),
  outputDir: process.env.CRAWLER_OUTPUT_DIR || path.resolve(rootDir, "data"),
  maxConcurrency: Number(process.env.CRAWLER_MAX_CONCURRENCY || 5),
  maxRetries: Number(process.env.CRAWLER_MAX_RETRIES || 3),
  antiBotMaxRetries: Number(process.env.CRAWLER_ANTI_BOT_MAX_RETRIES || 2),
  antiBotChallengeWaitMs: Number(process.env.CRAWLER_ANTI_BOT_CHALLENGE_WAIT_MS || 12000),
  antiBotBackoffBaseMs: Number(process.env.CRAWLER_ANTI_BOT_BACKOFF_BASE_MS || 1200),
  navigationTimeoutMs: Number(process.env.CRAWLER_NAV_TIMEOUT_MS || 30000),
  headless: parseBooleanEnv("CRAWLER_HEADLESS", true),
  browserChannel: process.env.CRAWLER_BROWSER_CHANNEL || null,
  antiBotHumanLikeRecovery: parseBooleanEnv("CRAWLER_ANTI_BOT_HUMAN_LIKE_RECOVERY", true),
  antiBotHumanLikeWaitMs: Number(process.env.CRAWLER_ANTI_BOT_HUMAN_LIKE_WAIT_MS || 8000),
  diagnosticsEnabled: parseBooleanEnv("CRAWLER_DIAGNOSTICS_ENABLED", true),
  diagnosticsOnMissingPrice: parseBooleanEnv("CRAWLER_DIAGNOSTICS_ON_MISSING_PRICE", false),
  diagnosticsNetworkEvidenceEnabled: parseBooleanEnv(
    "CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_ENABLED",
    true,
  ),
  diagnosticsNetworkEvidenceMaxItems: Number(
    process.env.CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_MAX_ITEMS || 8,
  ),
  diagnosticsNetworkEvidenceMaxPriceHints: Number(
    process.env.CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_MAX_PRICE_HINTS || 10,
  ),
  diagnosticsDir:
    process.env.CRAWLER_DIAGNOSTICS_DIR || path.resolve(rootDir, "data", "diagnostics"),
  storageStatePath: parseOptionalPath("CRAWLER_STORAGE_STATE_FILE"),
  cookiesFilePath: parseOptionalPath("CRAWLER_COOKIES_FILE"),
  proxyServer: process.env.CRAWLER_PROXY_SERVER || null,
  proxyUsername: process.env.CRAWLER_PROXY_USERNAME || null,
  proxyPassword: process.env.CRAWLER_PROXY_PASSWORD || null,
  proxyBypass: process.env.CRAWLER_PROXY_BYPASS || null,
  userAgent:
    process.env.CRAWLER_USER_AGENT ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
};
