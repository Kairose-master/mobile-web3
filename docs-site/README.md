# Local documentation site

From the repository root with Node.js 22.13 or newer and pnpm 10:

```sh
pnpm install --frozen-lockfile
pnpm build
cd docs-site
npm ci
npm run docs:build
npm run docs:preview
```

Open `http://localhost:4173/mobile-web3/`. The production build runs VitePress's internal link check and writes `.vitepress/dist/`. Use `npm run docs:dev` for live editing. Set `DOCS_BASE=/` (or another absolute URL path) on both build and preview to override the default `/mobile-web3/`.

`npm run docs:api` regenerates `site/api/` from every `packages/*/src/index.ts`. Run the root build first so workspace imports resolve to their emitted types. The `demo` package has no public `src/index.ts`. Do not hand-edit generated pages; fix their source comments instead. The documentation site's `npm ci` uses its own lockfile and is separate from the pnpm workspace.

Pull requests build and upload a review artifact only. Deployment is a separate manual workflow-dispatch job and requires GitHub Pages to be configured independently. This repository change does not enable Pages.
