APP_SCHEMA = "app"
WAREHOUSE_SCHEMA = "warehouse"

# Guardrails: cap how much a single sync will pull into memory, and how long a
# source read may run before aborting. Sources exceeding these fail loudly.
MAX_SYNC_ROWS = 500_000
SOURCE_QUERY_TIMEOUT_SECONDS = 30
