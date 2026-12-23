# Depot

The service at `depot.parties.app` that the desktop client of [Parties](https://github.com/Parties-App/parties) gets
its updates from: a Worker of Cloudflare in Rust, in front of R2 and KV. It holds the packages of each channel and
their signed manifests. A client goes by the signature, so nobody has to trust Depot, and there is no secret in it.

[docs/depot.md](docs/depot.md) says what it answers, whom it trusts, how it is set up, what it costs, how a release is
taken back, and what was never tried.

## Try it here

Rust and [Node](https://nodejs.org) 24. Nothing of this goes to Cloudflare.

```sh
git clone https://github.com/Parties-App/depot.git
cd depot
git submodule update --init parties       # without --recursive: its own submodules are not needed
cargo test

rustup target add wasm32-unknown-unknown
cargo install worker-build --version 0.9.0 --locked
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
cargo test --test local -- --ignored      # the real Worker, in the runtime of Cloudflare on this computer
npx wrangler deploy --dry-run             # what would be deployed
```

## Deploy it

Actions → **Deploy** → Run workflow, on the branch `main`. The run does all the checks, deploys, looks at the result from
outside, and says on its page what is out now, also when it failed. What has to be there before the first time is in
[docs/depot.md](docs/depot.md), section 7. Afterwards put the commit into `DEPOT_COMMIT` in `.github/workflows/rust.yml`
of Parties, which tries its release scripts against it.

## Go back

```sh
npm ci
npx wrangler login
npx wrangler rollback
```

Then take the commit back on `main`, or the next deployment brings it again.

## Raise the submodule

`parties` is there for the crate `parties-update`: the rules for names, channels and manifests that the client goes by. When
they change there, Depot has to know the new ones before the first release that uses them:

```sh
git -C parties fetch origin
git -C parties checkout <commit>          # one that is on GitHub
cargo test                                # writes Cargo.lock anew where it has to
git add parties Cargo.lock
```

Commit that and deploy it.

## Licence

[MIT](LICENSE)
