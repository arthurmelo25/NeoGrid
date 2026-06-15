export function extractIfFoodUrlMeta(url) {
  const empty = {
    cityState: null,
    storeSlug: null,
    storeId: null,
    itemId: null,
  };

  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);

    if (parts.length < 4 || parts[0] !== "delivery") {
      return {
        ...empty,
        itemId: parsed.searchParams.get("item"),
      };
    }

    return {
      cityState: parts[1] || null,
      storeSlug: parts[2] || null,
      storeId: parts[3] || null,
      itemId: parsed.searchParams.get("item"),
    };
  } catch {
    return empty;
  }
}
