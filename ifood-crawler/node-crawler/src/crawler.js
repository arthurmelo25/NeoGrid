import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { parseProductFromPage } from "./parser.js";
import { safeJsonParse, sleep, toIsoNow } from "./utils.js";
import { extractIfFoodUrlMeta } from "./urlMeta.js";

const BLOCK_MARKERS = [
  "um momento",
  "checking your browser",
  "cloudflare",
  "verify you are human",
  "attention required",
];

const PRICE_HINT_KEYS = new Set([
  "price",
  "pricevalue",
  "originalprice",
  "discountprice",
  "listprice",
  "saleprice",
  "unitprice",
  "unitminprice",
  "currentprice",
  "pricewithdiscount",
  "discountedprice",
]);

function textLooksBlocked(value) {
  const normalized = String(value || "").toLowerCase();
  return BLOCK_MARKERS.some((marker) => normalized.includes(marker));
}

async function waitForChallengePass(page, timeoutMs) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const [title, body] = await Promise.all([
      page.title().catch(() => ""),
      page.locator("body").innerText().catch(() => ""),
    ]);

    if (!textLooksBlocked(`${title}\n${body}`)) {
      return;
    }

    await page.waitForTimeout(1000);
  }
}

function buildProxyConfig(options) {
  if (!options.proxyServer) {
    return null;
  }

  const proxy = {
    server: options.proxyServer,
  };

  if (options.proxyUsername) {
    proxy.username = options.proxyUsername;
  }
  if (options.proxyPassword) {
    proxy.password = options.proxyPassword;
  }
  if (options.proxyBypass) {
    proxy.bypass = options.proxyBypass;
  }

  return proxy;
}

async function loadCookiesFromFile(cookiesFilePath) {
  if (!cookiesFilePath) {
    return [];
  }

  try {
    const raw = await fs.readFile(cookiesFilePath, "utf8");
    const parsed = safeJsonParse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((cookie) => cookie && typeof cookie === "object");
  } catch {
    return [];
  }
}

function buildDiagnosticBaseName(url, attempt) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const urlHash = createHash("sha1").update(url).digest("hex").slice(0, 12);
  return `${timestamp}-${urlHash}-a${attempt}`;
}

function objectHasItemId(node, itemId) {
  if (!node || typeof node !== "object" || !itemId) {
    return false;
  }

  const keys = ["id", "itemId", "item_id", "uuid", "code", "externalCode"];
  for (const key of keys) {
    const value = node[key];
    if (typeof value === "string" && value === itemId) {
      return true;
    }
  }

  return false;
}

function findPriceHints(node, maxHints) {
  const hints = [];

  function visit(value) {
    if (hints.length >= maxHints) {
      return;
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        visit(entry);
        if (hints.length >= maxHints) {
          return;
        }
      }
      return;
    }

    if (!value || typeof value !== "object") {
      return;
    }

    for (const [key, raw] of Object.entries(value)) {
      const normalizedKey = key.toLowerCase();
      if (PRICE_HINT_KEYS.has(normalizedKey)) {
        const asText = String(raw ?? "").trim();
        if (asText) {
          hints.push({ key, value: asText.slice(0, 120) });
          if (hints.length >= maxHints) {
            return;
          }
        }
      }
      visit(raw);
      if (hints.length >= maxHints) {
        return;
      }
    }
  }

  visit(node);
  return hints;
}

function buildNetworkEvidence(networkRecords, itemId, options) {
  if (!options.diagnosticsNetworkEvidenceEnabled || !Array.isArray(networkRecords)) {
    return [];
  }

  const maxItems = Math.max(1, options.diagnosticsNetworkEvidenceMaxItems);
  const maxPriceHints = Math.max(1, options.diagnosticsNetworkEvidenceMaxPriceHints);
  const selected = networkRecords.slice(0, maxItems);

  return selected.map((record) => {
    const parsed = record?.parsed;
    const topLevelKeys =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? Object.keys(parsed).slice(0, 20)
        : [];

    return {
      url: record?.url || null,
      status: record?.status ?? null,
      contentType: record?.contentType || null,
      hasItemIdMatch: objectHasItemId(parsed, itemId),
      topLevelKeys,
      priceHints: findPriceHints(parsed, maxPriceHints),
    };
  });
}

async function captureDiagnostics(page, options, payload) {
  if (!options.diagnosticsEnabled) {
    return null;
  }

  try {
    await fs.mkdir(options.diagnosticsDir, { recursive: true });

    const baseName = buildDiagnosticBaseName(payload.url, payload.attempt);
    const htmlPath = path.join(options.diagnosticsDir, `${baseName}.html`);
    const screenshotPath = path.join(options.diagnosticsDir, `${baseName}.png`);
    const metadataPath = path.join(options.diagnosticsDir, `${baseName}.json`);
    const networkPath = path.join(options.diagnosticsDir, `${baseName}.network.json`);

    const [title, bodyText, html] = await Promise.all([
      page.title().catch(() => ""),
      page.locator("body").innerText().catch(() => ""),
      page.content().catch(() => ""),
    ]);

    const networkEvidence = buildNetworkEvidence(payload.networkJsonRecords, payload.itemId, options);

    const metadata = {
      url: payload.url,
      attempt: payload.attempt,
      status: payload.status,
      errorType: payload.errorType,
      errorMessage: payload.errorMessage,
      itemId: payload.itemId || null,
      title,
      bodySnippet: String(bodyText).slice(0, 4000),
      capturedAt: toIsoNow(),
      networkEvidenceCount: networkEvidence.length,
      networkEvidencePath: networkPath,
      htmlPath,
      screenshotPath,
    };

    await Promise.allSettled([
      fs.writeFile(htmlPath, html, "utf8"),
      page.screenshot({ path: screenshotPath, fullPage: true }),
      fs.writeFile(networkPath, JSON.stringify(networkEvidence, null, 2), "utf8"),
      fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), "utf8"),
    ]);

    return metadataPath;
  } catch {
    return null;
  }
}

function classifyError(error) {
  const message = String(error?.message || "unknown_error");
  const normalized = message.toLowerCase();

  if (normalized.includes("timeout")) {
    return "timeout";
  }

  if (normalized.includes("net") || normalized.includes("socket") || normalized.includes("econn")) {
    return "network";
  }

  return "unknown";
}

async function attemptHumanLikeRecovery(page, waitMs) {
  try {
    const viewport = page.viewportSize() || { width: 1366, height: 768 };
    await page.mouse.move(80, 120);
    await page.mouse.move(Math.floor(viewport.width * 0.4), Math.floor(viewport.height * 0.35));
    await page.mouse.move(Math.floor(viewport.width * 0.75), Math.floor(viewport.height * 0.25));
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(700);
    await page.mouse.wheel(0, -350);
    await page.waitForTimeout(waitMs);
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => null);
  } catch {
    // Best-effort recovery; ignore errors from synthetic interactions.
  }
}

async function crawlSingleUrlWithRetry(context, url, options) {
  let lastError = null;
  let antiBotRetries = 0;
  let transientRetries = 0;
  let attempt = 0;
  const maxAttempts = Math.max(1, options.maxRetries + options.antiBotMaxRetries + 1);
  const urlMeta = extractIfFoodUrlMeta(url);

  while (attempt < maxAttempts) {
    attempt += 1;
    const page = await context.newPage();
    const networkJsonPayloads = [];
    const networkJsonRecords = [];
    const networkTasks = [];
    const maxNetworkPayloads = 30;

    const onResponse = (response) => {
      if (networkJsonPayloads.length >= maxNetworkPayloads) {
        return;
      }

      const task = (async () => {
        const headers = response.headers();
        const contentType = String(headers["content-type"] || "").toLowerCase();
        if (!contentType.includes("json")) {
          return;
        }

        const body = await response.text();
        const parsed = safeJsonParse(body);
        if (parsed && networkJsonPayloads.length < maxNetworkPayloads) {
          networkJsonPayloads.push(parsed);
          networkJsonRecords.push({
            url: response.url(),
            status: response.status(),
            contentType,
            parsed,
          });
        }
      })().catch(() => null);

      networkTasks.push(task);
    };

    page.on("response", onResponse);

    try {
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: options.navigationTimeoutMs,
      });

      await waitForChallengePass(page, options.antiBotChallengeWaitMs).catch(() => null);
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => null);

      await page.waitForTimeout(1500);
      await Promise.allSettled(networkTasks);

      const [html, text, title] = await Promise.all([
        page.content(),
        page.locator("body").innerText().catch(() => ""),
        page.title().catch(() => ""),
      ]);

      const parsed = parseProductFromPage({ html, text, title, url, networkJsonPayloads });

      if (parsed.isBlocked) {
        if (options.antiBotHumanLikeRecovery) {
          await attemptHumanLikeRecovery(page, options.antiBotHumanLikeWaitMs);

          const [reHtml, reText, reTitle] = await Promise.all([
            page.content().catch(() => html),
            page.locator("body").innerText().catch(() => text),
            page.title().catch(() => title),
          ]);

          const afterRecovery = parseProductFromPage({
            html: reHtml,
            text: reText,
            title: reTitle,
            url,
            networkJsonPayloads,
          });

          if (!afterRecovery.isBlocked) {
            const missingRequiredPrice = afterRecovery.price === null;
            return {
              url,
              ...urlMeta,
              status: missingRequiredPrice ? "missing_required_price" : "ok",
              productName: afterRecovery.productName,
              price: afterRecovery.price,
              discountPrice: afterRecovery.discountPrice,
              isUnavailable: afterRecovery.isUnavailable,
              blockDetected: false,
              dataCompleteness: missingRequiredPrice ? "partial" : "full",
              errorType: missingRequiredPrice ? "price_not_found" : null,
              errorMessage: null,
              attempts: attempt,
              crawledAt: toIsoNow(),
              diagnosticsPath: null,
            };
          }
        }

        const shouldRetry = antiBotRetries < options.antiBotMaxRetries && attempt < maxAttempts;
        if (shouldRetry) {
          antiBotRetries += 1;
          const backoffMs = Math.min(options.antiBotBackoffBaseMs * 2 ** (antiBotRetries - 1), 12000);
          await sleep(backoffMs);
          continue;
        }

        const diagnosticsPath = await captureDiagnostics(page, options, {
          url,
          attempt,
          itemId: urlMeta.itemId,
          networkJsonRecords,
          status: "page_error",
          errorType: "anti_bot_block",
          errorMessage: "Blocked by anti-bot challenge page",
        });

        return {
          url,
          ...urlMeta,
          status: "page_error",
          productName: parsed.productName,
          price: null,
          discountPrice: null,
          isUnavailable: false,
          blockDetected: true,
          dataCompleteness: "blocked",
          errorType: "anti_bot_block",
          errorMessage: "Blocked by anti-bot challenge page",
          attempts: attempt,
          crawledAt: toIsoNow(),
          diagnosticsPath,
        };
      }

      const missingRequiredPrice = parsed.price === null;
      const diagnosticsPath =
        missingRequiredPrice && options.diagnosticsOnMissingPrice
          ? await captureDiagnostics(page, options, {
              url,
              attempt,
              itemId: urlMeta.itemId,
              networkJsonRecords,
              status: "missing_required_price",
              errorType: "price_not_found",
              errorMessage: "Required price field was not found",
            })
          : null;

      return {
        url,
        ...urlMeta,
        status: missingRequiredPrice ? "missing_required_price" : "ok",
        productName: parsed.productName,
        price: parsed.price,
        discountPrice: parsed.discountPrice,
        isUnavailable: parsed.isUnavailable,
        blockDetected: false,
        dataCompleteness: missingRequiredPrice ? "partial" : "full",
        errorType: missingRequiredPrice ? "price_not_found" : null,
        errorMessage: null,
        attempts: attempt,
        crawledAt: toIsoNow(),
        diagnosticsPath,
      };
    } catch (error) {
      lastError = error;
      transientRetries += 1;
      const shouldRetry = transientRetries <= options.maxRetries && attempt < maxAttempts;
      if (!shouldRetry) {
        const diagnosticsPath = await captureDiagnostics(page, options, {
          url,
          attempt,
          itemId: urlMeta.itemId,
          networkJsonRecords,
          status: "page_error",
          errorType: classifyError(error),
          errorMessage: String(error?.message || "unknown_error"),
        });

        return {
          url,
          ...urlMeta,
          status: "page_error",
          productName: null,
          price: null,
          discountPrice: null,
          isUnavailable: false,
          blockDetected: false,
          dataCompleteness: "error",
          errorType: classifyError(error),
          errorMessage: String(error?.message || "unknown_error"),
          attempts: attempt,
          crawledAt: toIsoNow(),
          diagnosticsPath,
        };
      }

      const backoffMs = Math.min(500 * 2 ** (transientRetries - 1), 5000);
      await sleep(backoffMs);
    } finally {
      page.off("response", onResponse);
      await page.close();
    }
  }

  return {
    url,
    ...urlMeta,
    status: "page_error",
    productName: null,
    price: null,
    discountPrice: null,
    isUnavailable: false,
    blockDetected: false,
    dataCompleteness: "error",
    errorType: classifyError(lastError),
    errorMessage: String(lastError?.message || "unknown_error"),
    attempts: attempt,
    crawledAt: toIsoNow(),
    diagnosticsPath: null,
  };
}

async function runPool(items, workerCount, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function workerLoop() {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) {
        return;
      }
      results[index] = await worker(items[index], index);
    }
  }

  const workers = Array.from({ length: workerCount }, () => workerLoop());
  await Promise.all(workers);
  return results;
}

export async function crawlUrls(urls, options) {
  const launchOptions = {
    headless: options.headless,
  };
  const proxyConfig = buildProxyConfig(options);
  if (proxyConfig) {
    launchOptions.proxy = proxyConfig;
  }
  if (options.browserChannel) {
    launchOptions.channel = options.browserChannel;
  }

  const browser = await chromium.launch(launchOptions);
  const contextOptions = {
    userAgent: options.userAgent,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    extraHTTPHeaders: {
      "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    },
  };

  if (options.storageStatePath) {
    contextOptions.storageState = options.storageStatePath;
  }

  const context = await browser.newContext(contextOptions);

  const cookies = await loadCookiesFromFile(options.cookiesFilePath);
  if (cookies.length > 0) {
    await context.addCookies(cookies).catch(() => null);
  }

  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", {
      get: () => undefined,
    });
  });

  try {
    const results = await runPool(urls, options.maxConcurrency, (url) =>
      crawlSingleUrlWithRetry(context, url, options),
    );
    return results;
  } finally {
    await context.close();
    await browser.close();
  }
}
