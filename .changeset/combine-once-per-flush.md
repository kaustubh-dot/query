---
'@tanstack/query-core': minor
'@tanstack/lit-query': patch
---

`useQueries` and `QueriesObserver` with `combine` run it once for all queries that change before the notify manager flushes, not once per changed query. When the data of 100 new queries arrives before the next flush, for example from one batched request, this takes about 80% less work. A `combine` function that throws after an update no longer turns the queries into failed ones. The error is thrown when the notify manager flushes.

In Lit, `createQueriesController` runs `combine` once per changed query instead of twice.
