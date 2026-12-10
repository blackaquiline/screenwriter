// Bundles worker/index.ts into dist/_worker.js for Cloudflare Pages.
// Passes the branch being built (CF_PAGES_BRANCH, set by Pages) into the worker,
// so preview builds can tell they are previews.
import { build } from 'esbuild'

await build({
  entryPoints: ['worker/index.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: 'dist/_worker.js',
  define: { __PAGES_BRANCH__: JSON.stringify(process.env.CF_PAGES_BRANCH ?? '') },
})
