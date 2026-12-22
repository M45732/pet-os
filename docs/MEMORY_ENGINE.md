# Memory engine (phase 5)

The pet remembers facts about its user in `pet_memories` (plan 9). Users can see, correct and delete every memory (criterion 10); nothing is stored that the rule check rejects.

## Kinds and retention

| Kind           | Meaning                   | Retention     | Written by                |
| -------------- | ------------------------- | ------------- | ------------------------- |
| `short_term`   | context of the last hours | 1 day         | system                    |
| `working`      | state of a running task   | 14 days       | system                    |
| `episodic`     | shared experiences        | 365 days      | user, model (by approval) |
| `semantic`     | facts and preferences     | until deleted | user, model (by approval) |
| `procedural`   | routines                  | until deleted | user                      |
| `relationship` | how pet and user relate   | until deleted | user, model (by approval) |

Expired memories are deleted by `app_purge_expired_memories()` (worker, and optionally `pg_cron`). `memory_history` records create/update/delete with source and time but **no content**.

## Rule check (`checkMemory` in core)

Runs on every write, from the user, the model or the system:

- **Never stored**: passwords, PINs, one-time codes, API keys and tokens, card numbers (Luhn check), IBANs.
- **Sensitive** (GDPR Art. 9: health, religion, political opinion, sexual orientation, ethnic origin, trade union, biometrics): stored only with an explicit `allowSensitive` from the user; the model can never store them.
- Length limit 500 characters; empty content rejected.

## Model proposals (criterion 12)

The model may propose at most two memories per reply (`[[remember: …]]`). Each proposal becomes a `memory.save` task in `waiting_for_approval` with an `agent_approvals` row. On approval the task goes back to `pending`; the worker runs the rule check again and inserts the memory with source `model`. Rejected or expired proposals store nothing.

## Use in prompts

`selectMemories` picks up to six memories by word overlap with the current message, recency (90-day decay) and a small bonus for relationship memories; expired memories are skipped. Sensitive memories can only exist when the user stored them explicitly.

## Export and deletion

Memories and their history are part of the data export (`formatVersion` 4, section `ai`) and are deleted with the account (`ON DELETE CASCADE`).
