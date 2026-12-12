---
"ralph": patch
---

Split each dependency group into bounded batches so overflow tasks are scheduled. Ignore duplicate and unrelated completions and prevent restarting an active batch.
