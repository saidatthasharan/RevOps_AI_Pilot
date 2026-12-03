---
name: Approval integrity
description: Stable approval hashing across persistent document storage
---
Hash action documents with canonical key order, never insertion-order JSON.

**Why:** PostgreSQL JSONB reorders object keys; an identical approved action otherwise fails integrity checks after persistence.

**How to apply:** Any change to action payloads or hashing must include a database round-trip approval/idempotency test, not only an in-memory assertion.
