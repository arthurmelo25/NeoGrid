# Crawler iFood (Node + Java)

Implementacao focada em cenario real de coleta em escala com falhas esperadas.

## Estrutura

- `node-crawler`: coleta, retry, parse e persistencia.
- `java-ingestion`: leitura de saida do crawler para validacao e etapa de ingestao.

## Decisoes de arquitetura

1. Concorrencia controlada (`maxConcurrency`) para evitar saturacao e reduzir bloqueios.
2. Retry com backoff exponencial para falhas transientes de rede/timeouts.
3. Saida com status por URL:
   - `ok`
   - `missing_required_price`
   - `page_error`
   - erro tipado `anti_bot_block` quando houver pagina de desafio
4. Persistencia em JSON e CSV (`timestamp` + `latest`) para auditoria.
5. Parser com multiplas estrategias:
   - dados em JSON embarcado (`script`)
   - fallback por texto visivel (tokens `R$`)

## Campos coletados

- nome do produto (`productName`)
- preco (`price`) obrigatorio
- preco com desconto (`discountPrice`) quando disponivel

## Como rodar (Node)

Requisitos:

- Node 20+
- Playwright browser (run `npx playwright install chromium` após npm install)

Comandos:

```bash
cd ifood-crawler/node-crawler
npm install
npm run session:bootstrap  # Se usar autenticação
npm run crawl             # Execução simples (até ~50 URLs)
npm run crawl:batches     # Execução em lotes com checkpoint (recomendado para 100+ URLs)
```

Scripts auxiliares:

```bash
# Sessao e autenticacao
npm run session:bootstrap           # Inicia navegador manual para login

# Crawling
npm run crawl                       # Crawl simples (50-100 URLs)
npm run crawl:batches               # Crawl em lotes com checkpoint (recomendado)

# Relatorios e validacao
npm run report:diagnostics          # Agregar erros por tipo e dominio
npm run report:compare              # Comparar 2 ultimos runs
npm run report:markdown             # Gerar relatorio markdown
npm run report:json                 # Gerar resumo JSON com metricas
npm run quality:gate                # Validar qualidade (CI)
npm run pipeline:run                # Executar tudo em sequencia
```

Exemplo: processar 999 URLs em lotes de 50 com timeout curto:

```bash
CRAWLER_INPUT_FILE=../../Teste.md \
CRAWLER_BATCH_SIZE=50 \
CRAWLER_MAX_BATCHES=0 \
CRAWLER_NAV_TIMEOUT_MS=4000 \
CRAWLER_MAX_CONCURRENCY=6 \
npm run crawl:batches

npm run report:json
npm run quality:gate
```

Variaveis opcionais:

- `CRAWLER_INPUT_FILE` (default: `../../Teste.md`)
- `CRAWLER_OUTPUT_DIR` (default: `./data`)
- `CRAWLER_MAX_CONCURRENCY` (default: `5`)
- `CRAWLER_MAX_RETRIES` (default: `3`)
- `CRAWLER_ANTI_BOT_MAX_RETRIES` (default: `2`)
- `CRAWLER_BATCH_SIZE` (default: `50`, usado em `crawl:batches`)
- `CRAWLER_MAX_BATCHES` (default: `0`, usa todos os lotes)
- `CRAWLER_ANTI_BOT_CHALLENGE_WAIT_MS` (default: `12000`)
- `CRAWLER_ANTI_BOT_BACKOFF_BASE_MS` (default: `1200`)
- `CRAWLER_ANTI_BOT_HUMAN_LIKE_RECOVERY` (default: `true`)
- `CRAWLER_ANTI_BOT_HUMAN_LIKE_WAIT_MS` (default: `8000`)
- `CRAWLER_NAV_TIMEOUT_MS` (default: `30000`)
- `CRAWLER_HEADLESS` (default: `true`)
- `CRAWLER_BROWSER_CHANNEL` (ex: `chrome`)
- `CRAWLER_STORAGE_STATE_FILE` (arquivo Playwright storageState para sessao autenticada)
- `CRAWLER_COOKIES_FILE` (arquivo JSON de cookies para inserir no contexto)
- `CRAWLER_PROXY_SERVER` (ex: `http://host:port`)
- `CRAWLER_PROXY_USERNAME`
- `CRAWLER_PROXY_PASSWORD`
- `CRAWLER_PROXY_BYPASS`
- `CRAWLER_DIAGNOSTICS_ENABLED` (default: `true`)
- `CRAWLER_DIAGNOSTICS_ON_MISSING_PRICE` (default: `false`)
- `CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_ENABLED` (default: `true`)
- `CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_MAX_ITEMS` (default: `8`)
- `CRAWLER_DIAGNOSTICS_NETWORK_EVIDENCE_MAX_PRICE_HINTS` (default: `10`)
- `CRAWLER_DIAGNOSTICS_DIR` (default: `./data/diagnostics`)

### Diagnostico de falhas

Quando habilitado, o crawler grava para falhas:

- HTML da pagina
- screenshot full-page
- evidencia resumida de payload JSON de rede (`*.network.json`)
- metadata JSON com trecho do body e causa

O caminho do metadata aparece no campo `diagnosticsPath` da saida JSON/CSV.
O metadata inclui `networkEvidencePath` e `networkEvidenceCount` para rastrear o payload de API associado.

### Metadados de URL no resultado

Cada registro agora inclui colunas auxiliares para analise por origem:

- `cityState`
- `storeSlug`
- `storeId`
- `itemId`

Isso facilita identificar lojas/cidades com maior taxa de bloqueio ou falha de preco.

Cada registro tambem inclui:

- `dataCompleteness` (`full`, `partial`, `blocked`, `error`)
- `blockDetected` (`true/false`)

### Retry dedicado para anti-bot

O crawler usa politica separada para desafio anti-bot (`anti_bot_block`), evitando consumir retries de falha transiente de rede.

### Fluxo sugerido para sessao/proxy

1. Rode `npm run session:bootstrap`, conclua login/challenge manual e salve `storage-state.json`.
2. Para datasets pequenos (até 50 URLs): use `npm run crawl`.
   Para datasets grandes (100+ URLs): use `npm run crawl:batches` com `CRAWLER_BATCH_SIZE=50` (padrão).
3. Se necessario, configure `CRAWLER_PROXY_SERVER` e credenciais para reduzir bloqueios por IP.
4. Rode `npm run report:diagnostics` para consolidar erros e dominios apos a coleta.
5. Rode `npm run pipeline:run` para gerar relatorios completos e validar qualidade.

### Quality Gate (CI/cron)

`npm run quality:gate` valida a qualidade do ultimo run (`data/latest.json`) e retorna exit code 2 quando degrade:

- `CRAWLER_GATE_MIN_OK_RATE` (default: `5`)
- `CRAWLER_GATE_MAX_ANTI_BOT_RATE` (default: `90`)
- `CRAWLER_GATE_MAX_MISSING_PRICE_RATE` (default: `30`)

Exemplo:

```bash
CRAWLER_GATE_MIN_OK_RATE=20 CRAWLER_GATE_MAX_ANTI_BOT_RATE=70 npm run quality:gate
```

### Markdown report (CI artifact)

`npm run report:markdown` cria um comparativo em Markdown entre os 2 ultimos runs (`crawl-*.json`) e salva em:

- `data/reports/report-<timestamp>.md`
- `data/reports/latest-report.md`

Variavel opcional:

- `CRAWLER_REPORTS_DIR` para sobrescrever a pasta de saida dos relatorios.

### JSON report (dashboard/alerts)

`npm run report:json` gera um resumo estruturado com metricas e top listas em:

- `data/reports/summary-<timestamp>.json`
- `data/reports/latest-summary.json`

O JSON inclui agregacoes de evidencia de rede para priorizacao:

- `networkEvidenceSummary` (volume total de evidencia encontrada)
- `topStoresByNetworkEvidence`
- `topCitiesByNetworkEvidence`

### Pipeline unico (crawl + reports + gate)

`npm run pipeline:run` executa em sequencia:

1. `crawl` (opcional)
2. `report:diagnostics`
3. `report:compare`
4. `report:markdown`
5. `report:json`
6. `quality:gate`

Controle por variavel de ambiente:

- `CRAWLER_PIPELINE_SKIP_CRAWL=true` para rodar apenas pos-processamento
- `CRAWLER_PIPELINE_STRICT=true` para parar no primeiro erro
- `CRAWLER_PIPELINE_DEGRADED_STREAK_THRESHOLD` (default: `2`)
- `CRAWLER_PIPELINE_FAIL_ON_CRITICAL_ALERT=true` para retornar erro quando alerta critico

Resumo da execucao do pipeline:

- `data/reports/pipeline-<timestamp>.json`
- `data/reports/latest-pipeline.json`

O summary inclui bloco `baseline` com:

- taxas atuais x baseline anterior
- delta de taxas (`okRateDelta`, `antiBotRateDelta`, `missingPriceRateDelta`)
- tendencia (`improving`, `stable`, `degraded`, `mixed`, `unknown`)

O summary inclui bloco `alert` com:

- `level` (`ok`, `info`, `warning`, `critical`)
- `degradedStreak` e `degradedStreakThreshold`
- `failOnCriticalAlert`

## Como rodar (Java ingestion)

Requisitos:

- Java 21+
- Maven 3.9+

```bash
cd ifood-crawler/java-ingestion
mvn -q compile exec:java
```

Para apontar outro arquivo de entrada:

```bash
mvn -q compile exec:java -Dexec.args="../node-crawler/data/latest.json"
```

## Observacoes operacionais

### Processamento em escala

- Para datasets até 50 URLs: use `npm run crawl` com concorrencia `CRAWLER_MAX_CONCURRENCY=5`.
- Para datasets 50-500 URLs: use `npm run crawl:batches` com `CRAWLER_BATCH_SIZE=50` (padrão, ~2min por batch).
- Para datasets 500+ URLs: use `npm run crawl:batches` com `CRAWLER_MAX_BATCHES` limitado para execucoes incrementais.
- Para alta escala (>5000 URLs/dia), evolua para fila distribuida (Kafka/SQS) e workers horizontais.

### Resultado pratico (Teste.md - 999 URLs)

- 20 URLs testadas com sessao autenticada: **100% anti_bot_block** (Cloudflare desafio)
- Tempo por URL: ~1.7s (timeout 4s, concorrencia 6)
- Lojas top: Carrefour Hiper (7x), Droga Raia (3x), Farmácias Pague Menos (2x)
- Cidades: São Paulo (65%), Brasília (20%), Fortaleza (10%)
- Recomendacao: usar proxy residencial + browser channel Chrome para melhorar taxa de sucesso

### Diagnostico e observabilidade

- Cada falha gera HTML, screenshot e network evidence no diretorio `diagnostics/`
- Visualize agregacoes em `data/reports/latest-summary.json` (taxas, top lojas, top cidades)
- Monitor `networkEvidenceSummary` para validar captura de dados de API
- Use `npm run quality:gate` em CI/cron para alertar degradacao

### Robustez

- Parser usa multiplas estrategias: JSON embarcado, regex `R$`, fallback text
- Retry dedicado para anti-bot (nao consome retry de timeout)
- Checkpoint por batch garante nao-perda de dados em casos de falha
- Para mudancas de pagina, manter testes de parser com snapshots reais anonimizados
