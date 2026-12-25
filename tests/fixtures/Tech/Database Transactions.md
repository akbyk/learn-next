# Database Transactions

ACID. Isolation levels trade correctness for concurrency:

| Level | Prevents |
|---|---|
| Read committed | dirty reads |
| Repeatable read | non-repeatable reads |
| Serializable | all anomalies |

Postgres uses MVCC, so readers don't block writers. Old row versions are cleaned by VACUUM.
