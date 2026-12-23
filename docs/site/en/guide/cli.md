# Ride in the Terminal and CI

Run a saved [Course](./collection-runner.md) without the app. It works on Linux without a screen, and the code that builds, sends and judges requests is the same as in the app.

## Run a Course

You need Node.js 22.12 or later. `npx` runs the command without installing it.

```sh
npx --yes https://github.com/dohyeon-kr/free-rider/releases/download/vX.Y.Z/free-rider-cli.tgz \
  run open-api.collection.json --ride "Order flow" --env CI --env-var baseUrl=https://staging.example.com
```

Replace `vX.Y.Z` with a [release](https://github.com/dohyeon-kr/free-rider/releases) that has `free-rider-cli.tgz`. With a fixed version, a new release of the app cannot change your CI results. The libraries it needs are in the file, so nothing else is downloaded from npm.

To check a downloaded file, put `SHA256SUMS-cli.txt` from the same release next to it and run `sha256sum -c SHA256SUMS-cli.txt`.

```text
Ride: Order flow
Collection Shop · Environment CI

  ✓ 1. Log in  POST  200 74 ms
  ✗ 2. Place an order  POST  500 18 ms
     │ https://staging.example.com/orders
     │ HTTP 500 Internal Server Error
     │ {"error":"database is down"}
  - 3. Read the orders  GET  not run

Failed  1 of 3 steps passed · 1 failed · 1 not run · 176 ms
```

## The collection file

Use the `open-api.collection.json` that [Git Integration](./git.md) saves, or a file from **Export**. For a folder, the command looks for `open-api.collection.json` in it.

The file has the names of environment variables but not their values. Secrets typed straight into a request or its Auth are left out as well, so you pass the values when you run it. Write secrets as variables, such as <code v-pre>{{password}}</code>.

## Options

| Option | Meaning |
| --- | --- |
| `--ride <name>` | The Course to run. Not needed when there is only one. |
| `-e`, `--env <name>` | The environment. The default is the collection's default environment. |
| `--env-var <name=value>` | The value of a variable. Can be used many times. |
| `--vars-file <path>` | Reads variables from a `.env` file. |
| `--file <field=path>` | The file for a multipart request. When requests need different files, write `request name/field=path`. |
| `--reporter-json <path>` | Saves the result as JSON. |
| `--reporter-junit <path>` | Saves the result as JUnit XML. |
| `--lang <ko\|en>` | The language of the output. The default is the system language. |
| `--no-color` | No colors. |

With `-` as the path, a report goes to standard output and the text for people moves to standard error. With exit code `2` no report is made.

| Exit code | Meaning |
| --- | --- |
| `0` | Every step passed |
| `1` | A step failed, or the Ride was stopped |
| `2` | The command or its settings are wrong, and nothing was sent |

Steps are judged as [in the app](./collection-runner.md#ride-a-course): a step passes when its status is below 400 and no script failed.

## Secrets {#secrets}

Pass secrets as environment variables with `FREE_RIDER_VAR_` before the name. The value of `FREE_RIDER_VAR_password` goes into <code v-pre>{{password}}</code>. Upper and lower case matter.

When a name is given more than once, `--env-var` comes first, then `FREE_RIDER_VAR_`, then `--vars-file`.

- Values from `FREE_RIDER_VAR_` and `--vars-file` appear as <code v-pre>{{name}}</code> in the output and the reports. Values of one or two characters cannot be hidden.
- Tokens and cookies received during the run, and values under names such as password, are hidden too, by the [rules MCP uses](./mcp.md#secrets).
- A value in `--env-var` stays in the command line of your CI log. Use it only for values that may be public, such as an address.
- Reports hold the response body of failed steps only, up to 4,000 characters. A secret that neither its name nor its form gives away can remain, so check a report before you publish it.

## GitHub Actions

Add your secrets under **Settings → Secrets and variables → Actions** in the repository, then write this workflow.

```yaml
name: API tests
on: [pull_request]

permissions:
  contents: read

jobs:
  ride:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v6
        with:
          node-version: 24

      - name: Run the Course
        env:
          FREE_RIDER_VAR_password: ${{ secrets.API_PASSWORD }}
          FREE_RIDER_VAR_clientSecret: ${{ secrets.API_CLIENT_SECRET }}
        run: >
          npx --yes https://github.com/dohyeon-kr/free-rider/releases/download/vX.Y.Z/free-rider-cli.tgz
          run open-api.collection.json
          --ride "Order flow"
          --env CI
          --env-var baseUrl=https://staging.example.com
          --reporter-json results/ride.json
          --reporter-junit results/ride.xml

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: ride-results
          path: results/
```

The job fails when a step fails, and the reports are uploaded even then. GitHub does not give secrets to pull requests from forks.

The repository has an [example collection and a test server](https://github.com/dohyeon-kr/free-rider/tree/main/docs/examples/ci) to try. Free Rider runs this example for its own pull requests.

## OAuth 2.0

Requests that use Client Credentials in [OAuth 2.0](./requests.md#oauth) get their token by themselves. The token is gone when the run ends.

Authorization Code needs a login in a browser, so it cannot run here. Such a request fails and says why. For CI, use Client Credentials in the folder or request, or put a token you have into Bearer as a variable.

## Differences from the app

- **Concurrent requests**: only the app sends [concurrent requests](./concurrent-requests.md). <code v-pre>{{$index}}</code> is 1 in every step, as when you ride a Course in the app.
- **Cookies and variables**: a run starts with none and forgets them at the end. It does not use cookies from logins in the app.
- **Attached files**: the collection file does not say where files chosen in the app are, so name them with `--file`.
- **Courses through the Mock Proxy**: the command starts a local Mock Server itself and closes it at the end. Its Upstream is <code v-pre>{{baseUrl}}</code>, because an Upstream changed in the app is not in the collection file.
- **Environment variables that are switched off**: the collection file does not say so. The app does not send a request that uses one, but the command sends it with an empty value. It names the variables without a value when it runs.
- **Headers added by themselves**: `User-Agent` is `FreeRider/version`, `Accept` is `*/*` and `Accept-Language` is `*`. The app adds no `Accept`, and puts the system language in `Accept-Language`. If your server answers differently for these, write them in the request.
- **Headers you write**: a request with `Host` fails in both. `Origin`, a `Referer` of another site, `TE`, `Proxy-Authorization` and `Content-Length` on a GET fail in the app, but the command sends them. Only the app can send `Expect: 100-continue`.
- **Proxies and certificates**: those of Node.js, not of the system. Set a proxy with `NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY` (Node.js 22.21, or 24 and later), and a company certificate with `NODE_EXTRA_CA_CERTS`.
