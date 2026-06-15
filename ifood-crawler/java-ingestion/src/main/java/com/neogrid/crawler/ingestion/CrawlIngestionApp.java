package com.neogrid.crawler.ingestion;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

public class CrawlIngestionApp {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    public static void main(String[] args) throws IOException {
        Path inputPath = args.length > 0
            ? Path.of(args[0])
            : Path.of("..", "node-crawler", "data", "latest.json");

        if (!Files.exists(inputPath)) {
            System.err.println("Input file not found: " + inputPath.toAbsolutePath());
            System.exit(1);
        }

        List<CrawlRecord> records = MAPPER.readValue(
            Files.readString(inputPath),
            new TypeReference<>() {}
        );

        long ok = records.stream().filter(r -> "ok".equals(r.status())).count();
        long missingPrice = records.stream().filter(r -> "missing_required_price".equals(r.status())).count();
        long pageError = records.stream().filter(r -> "page_error".equals(r.status())).count();
        long antiBot = records.stream().filter(r -> "anti_bot_block".equals(r.errorType())).count();
        long withDiagnostics = records.stream().filter(r -> r.diagnosticsPath() != null && !r.diagnosticsPath().isBlank()).count();

        System.out.println("[ingestion] records=" + records.size());
        System.out.println("[ingestion] ok=" + ok + " missing_required_price=" + missingPrice + " page_error=" + pageError);
        System.out.println("[ingestion] anti_bot_block=" + antiBot + " with_diagnostics=" + withDiagnostics);

        Map<String, Long> errorsByType = records.stream()
            .filter(r -> r.errorType() != null && !r.errorType().isBlank())
            .collect(java.util.stream.Collectors.groupingBy(CrawlRecord::errorType, java.util.stream.Collectors.counting()));

        if (!errorsByType.isEmpty()) {
            System.out.println("[ingestion] errorsByType=" + errorsByType);
        }
    }
}
