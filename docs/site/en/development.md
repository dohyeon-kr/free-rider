# Development and Docs Build

## Run the application

```sh
npm ci
npm start
```

The app started from source uses the same data folder as the installed app, and keeps only its cookies apart. A branch from before that change deletes the saved cookies of the installed app. Start such a branch with another folder, for example `npm start -- --user-data-dir=/tmp/free-rider-dev`.

## Tests

```sh
npm test
npm run test:electron
```

Electron smoke tests use temporary files, a temporary repository, and a temporary HTTP server. They do not use the real user workspace. Screenshots are written to `test-results/`.

## macOS build

To check a local build without signing:

```sh
npm run dist:mac -- --config.mac.identity=null --config.electronFuses.resetAdHocDarwinSignature=true
```

The distribution pipeline produces DMG/ZIP artifacts for Apple Silicon (`arm64`) and Intel (`x64`).

## Command for the terminal

```sh
npm run build:cli
```

This makes `dist/free-rider-cli.tgz`, which [Terminal and CI](./guide/cli.md) describes. The release workflow adds it to the release, and `.github/workflows/cli.yml` runs the example in `docs/examples/ci` for pull requests.

## VitePress docs

Documentation source lives in `docs/site/`. VitePress is isolated as a docs-only package so it does not affect application runtime dependencies.

```sh
cd docs/site
npm install
npm run dev
```

Production build:

```sh
cd docs/site
npm run build
npm run preview
```

GitHub Pages deploys under the repository subpath, so the VitePress `base` is set to `/free-rider/`.

The Korean docs remain at the root paths, while English docs mirror the same structure under `/en/`. VitePress locale routing connects corresponding pages through the language menu.

## Docs deployment

`.github/workflows/docs.yml` watches changes to `docs/site/**`, `src/**`, and `build/icon-source/**` on `main`, builds VitePress, and deploys `docs/site/.vitepress/dist` to GitHub Pages.

Docs URL: <https://dohyeon-kr.github.io/free-rider/>
