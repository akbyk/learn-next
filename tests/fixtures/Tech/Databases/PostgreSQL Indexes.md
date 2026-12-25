---
tags: [databases]
---

# PostgreSQL Indexes

Default index type is B-tree: good for equality and range. A composite index on (a, b) helps queries on a, or a and b, but not b alone.

`EXPLAIN ANALYZE` shows whether the planner picked an index scan. For low-selectivity columns it often prefers a sequential scan, which is correct.

Every index slows writes and takes space.
