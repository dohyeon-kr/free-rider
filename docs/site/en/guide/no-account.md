# An API Client Without an Account

Free Rider is an API client for Mac that needs no sign-up and no login. Open it and you can create a request right away. This page covers what that means: where your data stays, when the app goes online and what you give up. It is based on the code of the app and the files it saved.

<img src="./images/no-account-en.webp" width="1200" height="760" alt="Free Rider, not logged in, after sending a request that returned 200 OK" />

## What works without an account

Everything does. HTTP, SSE and WebSocket requests, environments, OpenAPI Sync, Ride, the Mock Server and Git all work without logging in. There are no paid features.

If the API you are testing needs a login, that login is separate. See [Requests and Saving](./requests.md).

## Where your data stays

Your data is saved on this Mac in `~/Library/Application Support/open-api-client`. There is no Free Rider server.

| What | File | Encrypted |
| --- | --- | --- |
| Collections and environment values | `workspace.enc` | Yes |
| The last 200 requests | `network-history.enc` | Yes |
| OAuth tokens | `oauth-tokens.enc` | Yes |
| Cookies set by APIs | `Partitions/free-rider-api/Cookies` | Cookie values only |
| Response cache | `Partitions/free-rider-api/Cache` | No |

The key is kept in the macOS Keychain. Copied to another computer, the encrypted contents cannot be read.

The value of a cookie is encrypted. Its name, domain and expiry are saved as they are. Cookies that an older version saved without encryption are encrypted when you first open the updated app. If you go back to an older version after that, the saved cookies are deleted. Updating again does not bring them back, so you need to log in to your APIs again.

The response cache is not encrypted. It can hold request addresses and response bodies. A response with `Cache-Control: no-store` [is not stored in it](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control#no-store). If you share the Mac or worry about losing it, turn on [FileVault](https://support.apple.com/guide/mac-help/mh11785/mac), which encrypts the whole disk.

## When the app goes online

Besides the requests you send, the app itself connects to these places.

- **Update check**: after it starts and every 6 hours, it asks `update.electronjs.org` for a new version. It sends the app version and the type of Mac (Apple silicon or Intel).
- **Announcements**: it fetches the list from `github.com` when it starts and when you open Announcements.
- **Script documentation**: it fetches the page from `raw.githubusercontent.com` when you open the Script API reference in the app.

None of these receive your collections or requests. The app has no code that collects usage data or error reports.

[MCP, which connects AI tools](./mcp.md), is on from the start. It is open to this computer only, but an AI tool you connect can read your collections and may send what it reads to its AI provider. If you do not use it, press **MCP on** at the bottom right and turn it off.

## What you give up

- Nothing syncs to your other computers.
- You cannot view a collection on the web or invite teammates.
- If you lose the Mac, there is no way to recover the app's data.

To share with a team or keep a backup, [save the collection in Git](./git.md). Environment values are left out, and secrets found by name are blanked. Secrets written directly in an address or Body are not detected and go in as they are. Read [Values excluded from shared files](./git.md#values-excluded-from-shared-files) first.

## How far other apps go without an account

This is from each product's official documentation in December 2026.

| App | Without an account |
| --- | --- |
| Bruno | [No account is required](https://docs.usebruno.com/introduction/getting-started). Your email is used only if you buy a paid license. |
| Insomnia | You can use [Scratch Pad](https://developer.konghq.com/insomnia/storage/) before you log in. Its data is stored on your computer. |
| Postman | Signed out, you send requests with the [lightweight API Client](https://learning.postman.com/docs/getting-started/basics/using-api-client/). To use collections and environments, you sign in and move to a workspace. |

If you need the same data on several computers, or edit together with teammates, an app with accounts may suit you better.

## Check it yourself

You can list the saved files in a terminal.

```sh
ls -la ~/Library/Application\ Support/open-api-client
```

The `.enc` files are unreadable if you open them. The addresses the app connects to are in the [public source code](https://github.com/dohyeon-kr/free-rider).

## Related pages

- [Getting Started: install and send your first request](./getting-started.md)
- [Git Integration](./git.md)
- [Open Source and License](../license.md)
