# Screenwriter

A fast, distraction-free screenwriting app in the browser. See `docs/ROADMAP.md` for the structure and phase plan.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

The build is a static site (`dist/`). `wrangler.jsonc` deploys it to Cloudflare Workers: connect this repo in the Cloudflare dashboard (Workers & Pages > Create > Import a repository) with build command `npm run build` and deploy command `npx wrangler deploy`.

## Accounts

- The admin account is set by the Cloudflare secrets `AUTH_USER` and `AUTH_PASSWORD`.
- The admin can create, reset and delete other accounts at `/admin` (Tools > Manage accounts). They are stored in the `USERS` KV namespace with PBKDF2 password hashes. Wrangler creates that namespace on the first deploy.
- Other accounts can write but can't open `/admin`. Each person's scripts are kept in their own browser storage space.
- The free version at `/write` needs no account.
