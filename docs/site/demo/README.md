# Live app screens

The app screens on the landing page are the desktop app's own renderer in sandboxed iframes, not pictures. `RendererDemo.vue` holds the first screen; `AppScreen.vue` holds the ones further down.

## Source of truth

`npm run --prefix docs/site build` first runs `demo/build.mjs`. It reads `src/index.html`, copies its stylesheet dependencies and the renderer's transitive ESM imports into generated `public/demo/`, and adds only a browser adapter, bootstrap, and presentation overrides. A SHA-256 manifest makes the copied assets auditable. Generated output is not committed. Documentation CI also watches `src/**` so app UI changes rebuild the demo.

`bootstrap.mjs` installs `window.client` before loading the real `ui/app.js`. Electron integrations are not initialized. `window.appReady` gates the ready message.

| File | Role |
| --- | --- |
| `client.mjs` | In-memory stand-in for the desktop side of the app |
| `bootstrap.mjs` | Starts the app and talks to the page around it |
| `flight.mjs` | Draws the letters between Send and the response, over the app |
| `chrome.css` | Presentation overrides for a small frame |
| `samples.json` | Sample data for the OpenAPI and Git screens, written by `build-samples.mjs` |

## Screens

`demo/index.html` takes two query parameters. `lang` is `ko` (default) or `en`; the app translates itself from it. `view` picks the screen.

| `view` | Screen | Step pressed once when it comes into view |
| --- | --- | --- |
| `request` (default) | Request and response | Send |
| `spec` | OpenAPI change review | Sync spec |
| `git` | Collection diff | Commit, which opens the dialog without committing |
| `ride` | Requests run in order | Run |

The page sends `play` for that step and `select` to open one of the three sample requests. Both sides check the message source and origin. A visitor who already pressed Send does not get the automatic one. No request bodies, credentials, or response bodies are sent to the parent.

## Sample API

1. Login captures `{{authToken}}`; Profile reuses it. Sending Profile before Login returns a sample 401.
2. In Orders / Params, change `limit` (1–100) or add `status` (`paid`, `shipped`, or `pending`). Responses reflect edits.

JSON errors, validation errors, unsupported methods/URLs, cancellation, and reset are intentional demo states. Reset replaces the iframe and clears both request drafts and captured tokens. Save affects memory only. No localStorage, Electron IPC, filesystem, cookies, backend, or external API is used by the adapter. The existing `connect-src 'none'` CSP remains in place. Only `https://api.freerider.example` is simulated. Interceptors/assertion expressions are not evaluated; native-only methods fail with an explicit desktop-app message. Timings include an artificial delay and are not a performance benchmark.

## Local verification

```sh
npm install --prefix docs/site --no-package-lock
npm run --prefix docs/site test:demo
npm run --prefix docs/site build
(cd docs/site && npx playwright install chromium)
npm run --prefix docs/site smoke:demo
```

The smoke test serves the built site under `/free-rider/`, exercises the actual iframe, and captures desktop/mobile/English previews in `.vitepress/demo-artifacts/`. CI uploads them as `renderer-demo-preview` and blocks Pages deployment on a failing smoke test. After editing renderer source during `vitepress` development, run `node docs/site/demo/build.mjs` again to refresh generated assets.

## Generated files that are committed

```sh
npm install                              # repository root, for the app's YAML parser
node docs/site/demo/build-samples.mjs    # samples.json, from the app's own modules
npm run --prefix docs/site build
node docs/site/demo/build-og.mjs         # public/free-rider-og*.png, the link preview images
node docs/site/demo/build-icons.mjs      # build/icon-source/app-icon-*.png, the app icon and favicon
```
