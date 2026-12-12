---
"ralph": patch
---

Avoid stack overflow during dependency validation and ordering. Reuse a single graph for CLI summaries and task details, and select the next ready task without sorting all candidates.
