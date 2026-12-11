# Quire Engineering Constraints

Only judgment calls that `bun run typecheck`, `bun run lint`, and `bun test tests/contract` cannot catch live here.

- **No fabricated behavior**: never ship placeholder success routes, pretend PDFs, canned AI output, unsandboxed compiler fallbacks, or browser-authoritative durable state.
- **External I/O outside SQL**: complete provider, Git, blob, and hashing work before opening a transaction; `publish(tx)` performs final SQL only.
- **No uncertain replay or secret leaks**: never auto-replay uncertain external writes; keep plaintext tokens and credentials out of URLs, project files, exports, and logs.
- **Event test discipline**: subscribe to events before triggering the action under test, and dispose subscriptions/fixtures explicitly.
- **Bounded verification**: `bun run test` is unfiltered (some suites need Docker, TeX, or systemd). For fast local verification use `bun run typecheck`, `bun run lint`, `bun run verify:matrix`, and targeted `./node_modules/.bin/bun test <path>`. Do not treat scoped passes or dated evidence as whole-product acceptance.
