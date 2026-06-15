import {
  findValuesByKeyDeep,
  parseCurrencyToNumber,
  parsePriceTokensFromText,
  safeJsonParse,
} from "./utils.js";

const UNAVAILABLE_MARKERS = [
  "produto indisponivel",
  "item indisponivel",
  "não está disponível",
  "nao esta disponivel",
  "indisponivel",
  "esgotado",
];

const BLOCK_MARKERS = [
  "um momento",
  "checking your browser",
  "cloudflare",
  "verify you are human",
  "attention required",
  "aguarde enquanto verificamos",
];

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function pickPrices(candidates) {
  const filtered = candidates.filter((n) => n !== null && n > 0);
  if (filtered.length === 0) {
    return { price: null, discountPrice: null };
  }

  const unique = [...new Set(filtered)];
  unique.sort((a, b) => b - a);

  if (unique.length === 1) {
    return { price: unique[0], discountPrice: null };
  }

  const [first, second] = unique;
  if (first > second) {
    return { price: first, discountPrice: second };
  }

  return { price: first, discountPrice: null };
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function getItemIdFromUrl(url) {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.searchParams.get("item");
  } catch {
    return null;
  }
}

function extractJsonLikeFromScript(scriptContent) {
  const candidates = [];
  const trimmed = scriptContent.trim();

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    candidates.push(trimmed);
  }

  const assignmentRegexes = [
    /__NEXT_DATA__\s*=\s*([\s\S]*?);\s*$/m,
    /__INITIAL_STATE__\s*=\s*([\s\S]*?);\s*$/m,
    /window\.[A-Za-z0-9_$]+\s*=\s*([\s\S]*?);\s*$/m,
  ];

  for (const regex of assignmentRegexes) {
    const match = scriptContent.match(regex);
    const maybeJson = match?.[1]?.trim();
    if (maybeJson && (maybeJson.startsWith("{") || maybeJson.startsWith("["))) {
      candidates.push(maybeJson);
    }
  }

  const parsed = [];
  for (const candidate of candidates) {
    const asJson = safeJsonParse(candidate);
    if (asJson) {
      parsed.push(asJson);
    }
  }

  return parsed;
}

function collectDocumentsFromHtml(html) {
  const documents = [];
  const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRegex.exec(html)) !== null) {
    const scriptContent = match[1]?.trim();
    if (!scriptContent) {
      continue;
    }

    const extracted = extractJsonLikeFromScript(scriptContent);
    for (const doc of extracted) {
      documents.push(doc);
    }
  }

  return documents;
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

function collectItemScopedCandidates(documents, itemId) {
  if (!itemId) {
    return { names: [], prices: [] };
  }

  const names = [];
  const prices = [];

  function visit(node) {
    if (Array.isArray(node)) {
      for (const entry of node) {
        visit(entry);
      }
      return;
    }

    if (!node || typeof node !== "object") {
      return;
    }

    if (objectHasItemId(node, itemId)) {
      const localNames = findValuesByKeyDeep(node, ["name", "itemName", "productName", "description"]);
      const localPrices = findValuesByKeyDeep(node, [
        "price",
        "priceValue",
        "originalPrice",
        "discountPrice",
        "listPrice",
        "salePrice",
        "unitPrice",
        "unitMinPrice",
        "currentPrice",
        "priceWithDiscount",
        "discountedPrice",
      ]);

      names.push(...localNames);
      prices.push(...localPrices);
    }

    for (const value of Object.values(node)) {
      visit(value);
    }
  }

  for (const doc of documents) {
    visit(doc);
  }

  return { names, prices };
}

export function parseProductFromPage(pagePayload) {
  const { html, text, title, url, networkJsonPayloads = [] } = pagePayload;

  const normalizedText = normalizeText(`${title}\n${text}`);
  const isUnavailable = UNAVAILABLE_MARKERS.some((marker) => normalizedText.includes(marker));
  const isBlocked = BLOCK_MARKERS.some((marker) => normalizedText.includes(marker));

  const itemId = getItemIdFromUrl(url);
  const htmlDocuments = collectDocumentsFromHtml(html);
  const allDocuments = [...htmlDocuments, ...networkJsonPayloads];

  let bestName = null;
  const priceCandidates = [];

  const scoped = collectItemScopedCandidates(allDocuments, itemId);
  const scopedName = firstNonEmpty(scoped.names);
  if (scopedName) {
    bestName = scopedName;
  }
  for (const scopedPrice of scoped.prices) {
    priceCandidates.push(parseCurrencyToNumber(scopedPrice));
  }

  for (const parsed of allDocuments) {
    const names = findValuesByKeyDeep(parsed, ["name", "itemName", "productName", "description"]);
    const maybeName = firstNonEmpty(names);
    if (!bestName && maybeName) {
      bestName = maybeName;
    }

    const prices = findValuesByKeyDeep(parsed, [
      "price",
      "priceValue",
      "originalPrice",
      "discountPrice",
      "listPrice",
      "salePrice",
      "unitPrice",
      "unitMinPrice",
      "currentPrice",
      "priceWithDiscount",
      "discountedPrice",
    ]);

    for (const price of prices) {
      if (Array.isArray(price)) {
        for (const nested of price) {
          priceCandidates.push(parseCurrencyToNumber(nested));
        }
      } else {
        priceCandidates.push(parseCurrencyToNumber(price));
      }
    }
  }

  if (!bestName && title && title.trim()) {
    bestName = title.trim();
  }

  const fallbackTextPrices = parsePriceTokensFromText(text);
  for (const fallbackPrice of fallbackTextPrices) {
    priceCandidates.push(fallbackPrice);
  }

  const { price, discountPrice } = pickPrices(priceCandidates);

  return {
    productName: bestName,
    price,
    discountPrice,
    isUnavailable,
    isBlocked,
  };
}
