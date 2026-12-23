# Depot

The update service of Parties, a Worker of Cloudflare in Rust. [docs/depot.md](docs/depot.md) is the source of truth: read
the section before you change what it describes, and bring it up to date in the same change.

## Rules

- **Nothing is deployed without the owner's word:** not by the button, not with `wrangler deploy`, not with `wrangler
  rollback`. Of `wrangler`, only `deploy --dry-run` runs unasked. The same goes for whatever makes, changes or deletes
  something at Cloudflare.
- **No secrets:** no key, no token, and none is needed. The token for a deployment is in the environment `cloudflare` on
  GitHub, and in one step of one job. No code that is built may run beside it.
- **One home for a rule.** Names, channels, manifests and signatures come from `parties-update` in the submodule. They are
  changed in Parties, never here, and nothing in `parties/` is edited.
- **Untrusted input:** nothing in a request may panic, and every size and count has a named bound.
- What Depot decides knows nothing of Cloudflare and is tested natively. `src/cloudflare.rs` is the platform.
- No `unsafe`. The one exception counts memory in `tests/requests.rs`.
- No line over **150 characters**, no source file over **600 lines**. Split by responsibility.
- Code, comments, documents and commit messages are in English. No names of people or machines, no local paths.
- Say what was tried and what was not. What Cloudflare does was read in its documentation until somebody saw it.

## Checks

```sh
cargo fmt --check
cargo clippy --all-targets --no-deps --locked -- -D warnings
cargo clippy --target wasm32-unknown-unknown --no-deps --locked -- -D warnings
cargo test --locked
cargo test --test local --locked -- --ignored
node --test .github/scripts/deploy.test.mjs
npx wrangler deploy --dry-run
cargo deny --locked check
```

`.github/workflows/checks.yml` does the same and looks at the limits.
