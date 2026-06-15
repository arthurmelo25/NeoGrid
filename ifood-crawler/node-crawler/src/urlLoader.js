import fs from "node:fs/promises";

const URL_REGEX = /https:\/\/www\.ifood\.com\.br\/delivery\/[\S]+/g;

export async function loadUrlsFromFile(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  const matches = raw.match(URL_REGEX) || [];
  const deduped = [...new Set(matches.map((u) => u.trim()))];
  return deduped;
}
