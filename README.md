<p align="center"><img src="brand/githydra-logo-web.png" alt="Githydra" width="320"></p>

# Githydra

A free, local-first Git client. No accounts, no paywalled features, no telemetry.

| Folder | What |
|---|---|
| `app/` | The desktop app: React + TypeScript UI with a Tauri 2 + Rust (`git2`) backend in `app/src-tauri`. |
| `site/forgejo/` | Landing page, theme and logo for the project Forgejo server. |

## Run the UI
```
cd app && pnpm install && pnpm dev
```

## Design
Theme tokens come from BoardHydra (`app/src/index.css`): dark violet, gold accent, Cinzel + Inter.
