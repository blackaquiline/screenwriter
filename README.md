# Screenwriter

A fast, distraction-free screenwriting app in the browser. See `docs/ROADMAP.md` for the structure and phase plan.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```

The build is a static site (`dist/`). `wrangler.jsonc` deploys it to Cloudflare Workers: connect this repo in the Cloudflare dashboard (Workers & Pages > Create > Import a repository) with build command `npm run build` and deploy command `npx wrangler deploy`.
