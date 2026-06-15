export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function toIsoNow() {
  return new Date().toISOString();
}

export function parseCurrencyToNumber(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  const cleaned = String(value)
    .replace(/R\$/g, "")
    .replace(/\./g, "")
    .replace(/,/g, ".")
    .replace(/[^\d.\-]/g, "")
    .trim();

  if (!cleaned) {
    return null;
  }

  const asNumber = Number(cleaned);
  return Number.isFinite(asNumber) ? asNumber : null;
}

export function parsePriceTokensFromText(text) {
  if (!text) {
    return [];
  }

  const regex = /R\$\s*\d{1,3}(?:\.\d{3})*,\d{2}/g;
  const matches = text.match(regex) || [];
  const prices = matches
    .map((token) => parseCurrencyToNumber(token))
    .filter((n) => n !== null);

  return [...new Set(prices)];
}

export function findValuesByKeyDeep(node, wantedKeys) {
  const keys = new Set(wantedKeys.map((k) => k.toLowerCase()));
  const values = [];

  function visit(current) {
    if (Array.isArray(current)) {
      for (const entry of current) {
        visit(entry);
      }
      return;
    }

    if (!current || typeof current !== "object") {
      return;
    }

    for (const [key, value] of Object.entries(current)) {
      if (keys.has(String(key).toLowerCase())) {
        values.push(value);
      }
      visit(value);
    }
  }

  visit(node);
  return values;
}

export function safeJsonParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
