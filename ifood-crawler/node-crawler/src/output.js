import fs from "node:fs/promises";
import path from "node:path";

function csvEscape(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const raw = String(value);
  if (/[",\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function toCsvRows(items) {
  const header = [
    "url",
    "cityState",
    "storeSlug",
    "storeId",
    "itemId",
    "status",
    "dataCompleteness",
    "blockDetected",
    "productName",
    "price",
    "discountPrice",
    "isUnavailable",
    "errorType",
    "errorMessage",
    "attempts",
    "crawledAt",
    "diagnosticsPath",
  ];

  const rows = [header.join(",")];

  for (const item of items) {
    const line = [
      item.url,
      item.cityState,
      item.storeSlug,
      item.storeId,
      item.itemId,
      item.status,
      item.dataCompleteness,
      item.blockDetected,
      item.productName,
      item.price,
      item.discountPrice,
      item.isUnavailable,
      item.errorType,
      item.errorMessage,
      item.attempts,
      item.crawledAt,
      item.diagnosticsPath,
    ].map(csvEscape);

    rows.push(line.join(","));
  }

  return rows.join("\n");
}

export async function persistRunOutput(outputDir, items) {
  await fs.mkdir(outputDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const jsonPath = path.join(outputDir, `crawl-${timestamp}.json`);
  const csvPath = path.join(outputDir, `crawl-${timestamp}.csv`);
  const latestJsonPath = path.join(outputDir, "latest.json");
  const latestCsvPath = path.join(outputDir, "latest.csv");

  const jsonData = JSON.stringify(items, null, 2);
  const csvData = toCsvRows(items);

  await Promise.all([
    fs.writeFile(jsonPath, jsonData, "utf8"),
    fs.writeFile(csvPath, csvData, "utf8"),
    fs.writeFile(latestJsonPath, jsonData, "utf8"),
    fs.writeFile(latestCsvPath, csvData, "utf8"),
  ]);

  return {
    jsonPath,
    csvPath,
    latestJsonPath,
    latestCsvPath,
  };
}
