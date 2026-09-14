# Build notes

The private workspace includes a concise, versioned record of shipped BH
increments. `src/control/build-notes.ts` is the canonical source. The homepage
and the read-only CLI consume the same entries:

```text
npm run notes
npm run notes -- json
```

Add one newest-first entry after a bounded increment ships. Keep the language
factual and useful in a future review: explain the behavior that changed, name
the short Git commit, and add a few stable areas. Do not include credentials,
private infrastructure identifiers, customer data, speculative earnings, or
transient probe counts.

The journal is deployment metadata rather than operational state. It does not
write to SQLite, alter proposals, authorize execution, or claim that a release
produced revenue.
