# Contributing to Githydra

Thanks for helping. Githydra is a Tauri 2 desktop app: a Rust backend that drives
the real `git` binary, and a React + TypeScript front end.

## Before you start

- Open an issue for anything larger than a small fix, so the approach can be
  agreed first.
- Search existing issues and pull requests.
- Keep pull requests focused. One feature or fix per PR is easier to review.

## Set up

You need Node 20.19+ (or 22.12+), pnpm, a Rust toolchain (see
`app/src-tauri/rust-toolchain.toml`) and Git on your `PATH`.

```
cd app
pnpm install
pnpm tauri dev      # the full desktop app
pnpm dev            # UI only, placeholder backend, for styling
```

## Checks before you push

From `app/`:

```
pnpm exec tsc -b
pnpm test
pnpm exec oxlint
cd src-tauri && cargo check && cargo test --lib
```

All four should pass. The UI itself cannot be checked by these, so say in the
PR what you ran and what you only looked at.

## Code layout

- `app/src-tauri/src/` — Rust backend. Reads use `git2`; anything that changes
  a repo or touches the network shells out to the system `git` via `ops.rs` /
  `cli.rs`. Every Tauri command returns `Result<T, String>` and takes the repo
  `path` first.
- `app/src/` — React UI. Call the backend through an `api*.ts` wrapper, never
  `invoke` from a component. Pure logic goes in a `.ts` file with a vitest test.
- `app/src/index.css` and `themes.css` — colours come from CSS variables so all
  themes work. Do not hard-code colours.
- `site/forgejo/` — the project Forgejo server's landing page and theme.

## Command arguments

Validate anything that becomes a git argument: refs through `valid_ref`, paths
after `--`, and no string concatenation into shell lines. Prefer building an
argument vector and passing it to the `git` helper.

## Commits

- Write a short imperative subject, then a body that explains why when the
  change is not obvious.
- Keep the tree buildable at every commit.
- Do not commit secrets, tokens, certificates or infrastructure config.

## Licence

By contributing you agree that your work is released under the MIT licence in
[LICENSE](LICENSE).
