# Forgejo customisation

Home page, theme and logo for the Githydra Forgejo server (`custom/` is mounted into Forgejo as `/var/lib/gitea/custom`).

- `custom/templates/home.tmpl`: the public landing page (BoardHydra palette: dark violet, gold, Cinzel + Inter).
- `custom/public/assets/css/theme-githydra.css`: the `githydra` UI theme (imports Forgejo's dark theme, overrides colours).
- `custom/public/assets/img/`: logo and favicon. `custom/public/assets/githydra/`: hero image and fonts.
- `deploy.sh`: copies `custom/` into the container and restarts it.

Server settings that go with it (set in the compose environment, which is kept out of this repo):
`FORGEJO__server__APP_NAME=githydra.dev`, `FORGEJO__ui__THEMES=githydra,forgejo-auto,forgejo-light,forgejo-dark`, `FORGEJO__ui__DEFAULT_THEME=githydra`.

`githydra.dev` is a display name only. The real hostname stays `git.dpsusa.dev` until the githydra.dev domain is bought and routed.
