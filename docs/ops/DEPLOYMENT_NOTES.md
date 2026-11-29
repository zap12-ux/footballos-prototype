# Deployment notes: what changes between the dev servers and a built deployment

Checked on 2026-11-29 in a cloud container, in real Chrome, against the built app (`npm run build`, API started with
`npm start`, `NODE_ENV=production`) behind a small same-origin reverse proxy that served `apps/web/dist` and forwarded
`/api` and `/media`. HTTPS used a throwaway self-signed certificate. Run A used no base path. Run B used
`VITE_BASE_PATH=/footballos/`. Not tested: a real host, a real certificate, a CDN, a separate worker process, a real
Ollama server.

## What worked in production mode
- Build, start, MFA sign-in, direct loads of `/app/plans`, `/app/film` and `/sign-in`, a signed-out share link
  rendering, and no console errors other than cancelled navigations and the expected 401 on `/auth/me` for an
  anonymous visitor.
- Session cookie flags with `COOKIE_SECURE=true` over HTTPS: Secure, HttpOnly, SameSite=Lax, Path=/.
- Under the `/footballos/` prefix: assets, router links, sign-in redirect, deep links and `/footballos/shared/<token>`.

## What a deployment must set or provide
1. **HTTPS.** Since D-021 the session cookie is Secure by default when `NODE_ENV` or `FOOTBALLOS_ENV` is `production`
   (either one is enough) and not Secure otherwise; `COOKIE_SECURE=true|false` overrides it. Over plain HTTP a Secure cookie would break
   sign-in, so serve a production deployment over HTTPS. (The cloud check above ran before D-021 and set the flag
   explicitly.)
2. **`SESSION_SECRET`** (32 or more characters) is required in production. **`PUBLIC_ORIGIN`** defaults to
   `http://localhost:5173`; share links are built from it, so set it to the public address.
3. **Path prefix.** The API builds share links as `${PUBLIC_ORIGIN}/shared/<token>`. Under a prefix, set
   `PUBLIC_ORIGIN` to include it (for example `https://host/footballos`). Only the resulting `/footballos/shared/<token>`
   path was tested, not the setting itself end to end. The web client calls `/api/v1/...` from the site root, so `/api`
   and `/media` must be routed at the root of the site.
4. **A reverse proxy for `/api` and `/media`.** The Vite proxy does not exist in a build, and the API does not serve the
   web files or set CORS headers.
5. **SPA fallback from the host.** Any path that is not a file must return `index.html` with HTTP 200 (this is what makes
   `/shared/<token>` and `/app/...` deep links work). The shipped `404.html` fallback, meant for GitHub Pages, returns
   HTTP 404 on deep links. A catch-all that also answers missing `.js` or `.css` files with `index.html` hides asset
   errors, so restrict it to extension-less paths.
6. **Headers.** The app sets no Cache-Control and no Content-Security-Policy. Add long caching for hashed files under
   `assets/`, no caching for `index.html`, and a CSP at the proxy.
7. **Worker.** `WORKER_INLINE` defaults to false, so run `npm run worker` as a second process, or set
   `WORKER_INLINE=true` for a single-process deployment.
8. **Data directory.** The default is `.data/dev`; point `FOOTBALLOS_DATA_DIR` at a persistent, backed-up location.
9. **Model.** Ollama runs on a host the staff controls (D-015). Use an instruct tag such as `qwen3-vl:8b-instruct`
   (D-020) and set `OLLAMA_HOST` and `FOOTBALLOS_AI_MODEL` accordingly.
