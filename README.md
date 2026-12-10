# Screenwriter

A fast, distraction-free screenwriting app in the browser. See `docs/ROADMAP.md` for the structure and phase plan.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

The build is a static site (`dist/`). `wrangler.jsonc` deploys it to Cloudflare Workers: connect this repo in the Cloudflare dashboard (Workers & Pages > Create > Import a repository) with build command `npm run build` and deploy command `npx wrangler deploy`.

### Hosting on your own subdomain (Cloudflare Pages)

To serve the app at a subdomain whose DNS stays with another host (for example `script.workingprint.com` on DreamHost), deploy it as a Cloudflare Pages project instead. Pages accepts a single CNAME record from any DNS provider.

- Build command: `npm run build:pages` (builds `dist/` and bundles `worker/` into `dist/_worker.js`)
- Build output directory: `dist`
- Bindings (Settings > Bindings): KV namespace `USERS`, D1 database `CLOUD`
- Secrets (Settings > Variables and Secrets): `AUTH_USER`, `AUTH_PASSWORD`
- Custom domain: add the subdomain in the Pages project, then add the CNAME record it shows at your DNS host

### Previews before going live

Cloudflare Pages builds every branch, so changes can be checked before they reach the live site.

- **Dev link:** https://dev.screenwriter-webapp.pages.dev always shows the `dev` branch. Merge pull requests into `dev` to try them together, then open one pull request from `dev` to `main` to put them live.
- **Per pull request:** each pull request gets its own preview link, posted on the pull request by the Cloudflare Pages bot (Preview URL and Branch Preview URL).
- **Login and data on previews:** previews use the Pages *Preview* environment, which has its own settings. In the Pages project, open Settings, switch the environment to Preview, and add the same secrets (`AUTH_USER`, `AUTH_PASSWORD`) and bindings (KV `USERS`, D1 `CLOUD`) as Production. Bind a separate KV namespace and D1 database (for example `screenwriter-preview-users` and `screenwriter-preview-cloud`) so testing never touches real accounts or scripts. The tables are created on first use. Without the secrets, preview links show "Login is not set up yet".

## Accounts

- The admin account is set by the Cloudflare secrets `AUTH_USER` and `AUTH_PASSWORD`.
- The admin can create, reset and delete other accounts at `/admin` (Tools > Manage accounts). They are stored in the `USERS` KV namespace with PBKDF2 password hashes. Wrangler creates that namespace on the first deploy.
- Anyone signed in to one of those accounts can change their own username and password at `/account` (Tools > Account settings). Both need their current password. A new username takes their cloud scripts, dictionary and browser scripts along, and their old username stays reserved so nobody else can take it. The admin's own sign-in stays in the Cloudflare secrets.
- Other accounts can write but can't open `/admin`. Each person's scripts are kept in their own browser storage space.
- The free version at `/write` needs no account.

## Cloud save

Signed-in people's scripts are also saved to the site (the `CLOUD` D1 database), so they can open them on any computer. The browser stays the main copy; changes are sent about once a minute and when the tab is hidden. Limits per person: 25 scripts and 25 MB (admin: 100 scripts, 100 MB), at most one save per script every 10 seconds, and 1,500 saves a day. Scripts are gzipped before they are stored. If a script was changed on two computers, the other version is kept as a separate script. The free version at `/write` doesn't use cloud save.
