package com.neogrid.crawler.ingestion;

public record CrawlRecord(
    String url,
    String status,
    String productName,
    Double price,
    Double discountPrice,
    Boolean isUnavailable,
    String errorType,
    String errorMessage,
    Integer attempts,
    String crawledAt,
    String diagnosticsPath
) {
}
