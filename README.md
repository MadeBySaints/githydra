# Gitstar

A free, local-first Git client. Everything is free except two-way GitHub sync (Pro, $4.99/mo, 1 machine per license).
GitHub **import/clone** stays free.

| Folder | What |
|---|---|
| `app/` | Desktop UI (React + TS + Vite). Tauri 2 + Rust (`git2`) backend goes in `app/src-tauri` (needs Rust installed). |
| `license-server/` | Go + SQLite license service, Ed25519-signed tokens, Docker + Cloudflare Tunnel (same pattern as BoardHydra). |
| `site/` | Landing page and account portal (todo). |
| `docs/` | Plan and decisions. |

## Run the UI
```
cd app && pnpm install && pnpm dev
```

## License server
```
cd license-server && go test ./... && cp .env.example .env && docker compose up -d --build
```
The server logs its public key on startup; embed that in the app to verify tokens offline.

## Design
Theme tokens come from BoardHydra (`app/src/index.css`): dark violet, gold accent, Cinzel + Inter.
