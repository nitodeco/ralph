---
"ralph": minor
---

Rename the Cursor agent provider to Grok Build (`"agent": "grok"`), which runs the official `grok` CLI headlessly. Existing configs with `"agent": "cursor"` keep working: `cursor` is accepted as an alias and migrated to `grok` when the config is loaded.
