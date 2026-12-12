---
"ralph": patch
---

Route terminal exits, signals, memory limits and update restarts through one cleanup handler. Restore the terminal once, stop only the active session and terminate owned agents and model helpers before handing off.
