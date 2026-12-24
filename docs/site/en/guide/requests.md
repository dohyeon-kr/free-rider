# Requests and Saving

## Collections, folders, and requests

Create a collection with `New collection` in the `Collection menu` (⋯), then add requests with `+`. Collections and folders can be collapsed or expanded, and you can switch the active collection from the selector next to the collection title.

The request editor provides these tabs:

| Tab | Purpose |
| --- | --- |
| Params | URL query parameters |
| Headers | Request headers |
| Body | String, form-urlencoded, or multipart body |
| Auth | Bearer / Basic / OAuth 2.0 authentication |
| Vars | Request-scoped variables |
| Docs | Request description |

## URL and HTTP method

HTTP request URLs must be absolute `http://` or `https://` addresses. Free Rider resolves variables such as <code v-pre>{{BASE_URL}}</code> before validating the URL.

Paste a `curl` command into the URL field to fill in the method, headers, and body as well.

Supported methods include `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, `QUERY`, and valid custom HTTP methods.

- `CONNECT` is not supported.
- `TRACE` and `TRACK` are not supported.
- Credentials in URLs such as `user:password@host` are not allowed. Use Auth or the `Authorization` header.
- `GET` and `HEAD` requests do not send a Body.

Every request goes to the server each time you send it. An earlier response is never used again, even with `Cache-Control: max-age`. If you add `If-None-Match` yourself, it is sent as typed, and a 304 from the server is shown as 304.

## Params and Headers

Only enabled entries are sent. A Params entry with an empty string value is not added to the query string.

Variable support differs by feature. During request execution, <code v-pre>{{NAME}}</code> is resolved in URLs, query values, header values, bodies, and Auth values.

## Body and file attachments

A regular Body is sent as a string after variable substitution. A multipart Body can contain both text and file parts.

- Variables can be used in multipart text values.
- Each multipart file can be up to **25MB**, and up to **50MB** in total per request.
- For multipart requests, Free Rider removes `Content-Type` so the runtime can attach the correct boundary through `FormData`.
- If a file slot can no longer be resolved, select the file again.

### Form URL Encoded

Choose **Form URL Encoded** as the Body type to edit the body as a key/value table. Enter raw values; at send time Free Rider substitutes variables and then encodes the fields as `application/x-www-form-urlencoded`, so Base64 values containing `+`, `/`, `=` as well as `&`, spaces, and non-ASCII text arrive unchanged on the server.

- Unless you set a `Content-Type` header yourself, `application/x-www-form-urlencoded` is added automatically. A header you set (for example with a `charset`) is used as-is.
- Unchecked rows are not sent. GET/HEAD requests get neither a body nor the automatic header.
- Form rows are stored in the request's `form` field; the existing `body` string is left untouched.

## Auth

Auth can be inherited from collection, folder, and request scopes. Auth explicitly set on a request takes precedence over parent scopes. When Auth is set, it also takes precedence over an `Authorization` header typed in Headers.

### Bearer

```text
Bearer {{accessToken}}
```

### Basic

Free Rider combines the username and password and creates a Base64 Basic Authorization header. Variables can also be used in Auth values.

### OAuth 2.0 {#oauth}

Free Rider gets a token, sends it in a `Bearer` header, and fetches a new one when it expires. Set it on a collection or folder and every request below shares one token. Each environment has its own token.

| Grant Type | For | How the token is fetched |
| --- | --- | --- |
| Authorization Code (PKCE) | APIs where a user logs in | Press **Get token** and log in with your default browser |
| Client Credentials | APIs between servers | Automatically, when a request is sent |

Implicit and Password are not supported because they are [no longer recommended](https://www.rfc-editor.org/rfc/rfc9700.html).

1. Choose **OAuth 2.0** as the **Auth type** and fill in the Auth URL, Access Token URL and Client ID. Enter a Client Secret only if you have one.
2. Register the Callback URL with the login server. If you leave it empty it is `http://127.0.0.1/callback`, with a free port for each login. If your server needs the exact port, choose one, such as `http://127.0.0.1:8765/callback`, and enter the same address in both places. It is sent exactly as you type it, including a final `/`.
3. Press **Get token** and log in with the browser. The login stops after 5 minutes, or when you press **Cancel**.

- **Expiry**: from one minute before the end, a new token is fetched before a request is sent. Rides do the same. If that fails, the request is not sent and you see why.
- **When you have to log in again**: sending a request or running a Ride never opens the browser by itself. Log in from the Auth tab.
- **When the server ends a token early**: the response is 401 and the log says why. Get a new token in the Auth tab.
- **Clear**: removes the token from this computer only. It does not log you out at the server. Deleting a collection, folder, request or environment and saving also removes its tokens.
- **Extra parameters**: if your server takes more values, add them to the Auth URL, such as `?prompt=consent`.

Tokens are encrypted in a file separate from your collections, so they never reach a Git repository, an exported file, Track or an AI tool. The Client Secret follows the same [sharing rules](./git.md#values-excluded-from-shared-files) as a password. In a collection you share with your team, write it as a variable such as <code v-pre>{{CLIENT_SECRET}}</code>.

You have to log in again after renaming the folder or changing an address, the Client ID or the Scope. A WebSocket cannot carry headers, so no token is sent with it.

## SSE and WebSocket

Choose HTTP, SSE or WebSocket under **Type** in the **New request** dialog. Press **Connect** or <kbd>Cmd</kbd> + <kbd>Enter</kbd> to open the connection, and **Disconnect** to close it.

| Type | URL | Tabs |
| --- | --- | --- |
| SSE | HTTP, HTTPS | Params, Headers, Auth, Vars, Settings, Docs |
| WebSocket | WS, WSS | Params, Protocols, Vars, Settings, Docs |

If you enter an `http://` or `https://` URL for WebSocket, it is converted to `ws://` or `wss://`.

- WebSocket cannot send custom handshake headers. To authenticate, use query parameters or a subprotocol in the Protocols tab.
- To send a WebSocket message, type it and press **Send**.
- SSE sends cookies saved from earlier logins along with a `Cookie` header you typed. If names match, the typed value wins.
- SSE does not send `Cache-Control: no-cache` on its own. Add it in Headers if you need it.

**Reconnect automatically** in the Settings tab is on by default. SSE stops with an error if the server answers the first connection with an HTTP error (for example, 404) or the response is not `text/event-stream`.

Once connected, SSE reconnects after a drop, sending `Last-Event-ID` and using the interval the server sends in `retry`. If a reconnect gets 5xx or 429, it retries at growing intervals of up to 60 seconds. Other 4xx responses stop it.

One event or message can be up to 1MB. The screen keeps the latest 300 events.

Collection Interceptors do not run on SSE or WebSocket connections. These requests cannot be added to a Ride, which takes HTTP requests only.

To follow along with a test server, see [Test an SSE Response on Mac](./test-sse.md) and [Test a WebSocket Connection on Mac](./test-websocket.md).

## Saving and tabs

<kbd>Cmd</kbd> + <kbd>S</kbd> saves the open request, and <kbd>Shift</kbd> + <kbd>Cmd</kbd> + <kbd>S</kbd> saves the whole workspace. The workspace is encrypted and stays on this Mac. The file from just before the last save is kept as `workspace.enc.bak`.

The values of cookies set by APIs are saved encrypted too. Cookies without an expiry are gone when you quit the app.

If there are unsaved changes, Free Rider asks before closing or reloading.

- Closing the window: **Save and close**, **Keep editing**, **Close without saving**
- Reloading (<kbd>Cmd</kbd> + <kbd>R</kbd>): **Keep editing**, **Reload without saving**
- Closing a tab: **Save and close**, **Discard and close**, or cancel

The tab context menu can close the current tab, other tabs, saved tabs, or all tabs.

To delete a collection, open the ⋯ menu next to its name in the list and choose **Delete collection**. After you delete the last one, Free Rider offers to create a new collection or import a file.

### Delete a folder

**Delete folder** in the folder menu removes only the folder. Its requests and subfolders are kept and move up one level. Variables, headers, and auth set on the folder are deleted with it, so check whether the moved requests relied on them. If a folder with the same name already exists at the destination, nothing is deleted and Free Rider asks you to rename it first.

### Export a collection

**Export collection** in the ⋯ menu next to a collection's name in the list saves a collection to a file you can share. Environment variables are included by name only, without values. Secrets typed directly into a request's Auth, Headers, Params, Vars, or Form are blanked too, and the dialog lists them before you export. The values in the app do not change. To include them, select **Include secret values as they are**.

Values written directly in URLs, Bodies, Interceptor code, or Mock response bodies are exported as they are, so replace them with variables such as <code v-pre>{{TOKEN}}</code> first. Saving to a Git repository follows the [same rules](./git.md#values-excluded-from-shared-files).

## Responses and Console

The Body tab of the response area displays the server response. If no response arrives, the same place shows **No response received** with the reason, and **Open Console** opens the details. If the response arrived but an Interceptor failed, the error appears above the response. A request you cancel is shown as **Cancelled**, not as a failure.

Script logs appear in the Console tab. Free Rider reads response bodies up to **10MB**.

The network timeout is **30 seconds**. HTTP redirects are not followed automatically and are treated as errors.

### Find in response {#find-in-response}

<kbd>Cmd</kbd> + <kbd>F</kbd> searches the response tab you are looking at. <kbd>Enter</kbd> or <kbd>Cmd</kbd> + <kbd>G</kbd> goes to the next match, adding <kbd>Shift</kbd> goes back, and <kbd>Esc</kbd> closes the search.

## Compare responses {#compare-responses}

The **Compare** tab of the response area puts two responses to the same request side by side and shows only what changed. It compares the status code, headers, and body. For JSON, key order and indentation do not count: only lines whose value changed are marked. If the two responses belong to different requests, the method and address of each are shown.

- **With an earlier response**: send the request again and open **Compare** to see it against the one before. Pick an older one from the list at the top, or with **Compare with current** in the **History** tab.
- **With another environment**: choose **Compare with another environment** and pick one. The request on your screen is sent there too. If you edited the request or the environment after the last response, it is sent to both environments again. Your selected environment stays the same. Methods other than GET, HEAD, OPTIONS, and QUERY can change data, so Free Rider asks before sending them.

You can leave out values that change on every send. **Ignore times and ids** leaves out times, ids, and trace headers at once. To leave out a single value, hover over its line and choose **Ignore**. Ignored values are listed at the top; click one to compare it again. The choice is remembered per request on this Mac only, and never goes into the collection or a Git repository.

After a restart you can still compare with responses kept in Track. Track keeps up to 512KB of each body, so for larger ones you only see whether they are the same or different. If that cannot be known, it says the bodies could not be compared.

## Concurrent requests {#concurrent}

Send the same request many times at once to see whether it is processed twice or slows down. Choose **Concurrent requests** above the request. See [Concurrent requests](./concurrent-requests.md) for details.

## Quick find {#quick-find}

Press <kbd>Cmd</kbd> + <kbd>K</kbd> and type part of a name, address, or method to find requests, collections, folders, environments, Ride courses, menus, and actions. Choose with the arrow keys and open with <kbd>Enter</kbd>. On a request or course you searched for or moved to, <kbd>Cmd</kbd> + <kbd>Enter</kbd> opens it and sends or runs it right away. The bottom of the box shows which environment it goes to.

With nothing typed, what you opened recently comes first. Spaces do not have to match, and Korean names can be found by their first consonants.

## Keyboard shortcuts {#shortcuts}

In the app, press <kbd>Cmd</kbd> + <kbd>/</kbd> or choose **Shortcuts** at the bottom left.

| Request | Keys |
| --- | --- |
| Send / cancel | <kbd>⌘Enter</kbd> / <kbd>⌘.</kbd> |
| Save / save all | <kbd>⌘S</kbd> / <kbd>⇧⌘S</kbd> |
| New request / new folder | <kbd>⌘N</kbd> <kbd>⌘T</kbd> / <kbd>⇧⌘N</kbd> |
| Duplicate / rename | <kbd>⌘D</kbd> / <kbd>⇧⌘R</kbd> <kbd>F2</kbd> |
| Go to the URL | <kbd>⌘L</kbd> |
| Params to Docs tabs | <kbd>⌥⌘1</kbd> to <kbd>⌥⌘6</kbd> |
| Undo / redo an edit | <kbd>⌘Z</kbd> / <kbd>⇧⌘Z</kbd> |

| Response | Keys |
| --- | --- |
| Find in response, next / previous | <kbd>⌘F</kbd>, <kbd>⌘G</kbd> / <kbd>⇧⌘G</kbd> |
| Copy body | <kbd>⇧⌘C</kbd> |
| Compare responses | <kbd>⇧⌘D</kbd> |
| Body to Schema tabs | <kbd>⌥⇧⌘1</kbd> to <kbd>⌥⇧⌘6</kbd> |

| Find and go | Keys |
| --- | --- |
| Quick find | <kbd>⌘K</kbd> <kbd>⌘P</kbd> <kbd>⇧⌘P</kbd> |
| Find a request in the list | <kbd>⇧⌘F</kbd> |
| Switch environment / set up variables | <kbd>⇧⌘E</kbd> / <kbd>⌘E</kbd> |
| Collapse or expand the request list | <kbd>⌘&#92;</kbd> |
| Import collection file | <kbd>⌘O</kbd> |
| Settings / shortcuts | <kbd>⌘,</kbd> / <kbd>⌘/</kbd> |

| Tabs | Keys |
| --- | --- |
| Close / reopen closed tab | <kbd>⌘W</kbd> / <kbd>⇧⌘T</kbd> |
| Next tab | <kbd>⌃Tab</kbd> <kbd>⇧⌘]</kbd> <kbd>⌥⌘→</kbd> |
| Previous tab | <kbd>⌃⇧Tab</kbd> <kbd>⇧⌘[</kbd> <kbd>⌥⌘←</kbd> |
| Move left / right | <kbd>⌘[</kbd> / <kbd>⌘]</kbd> |
| Go to tab (9 is the last) | <kbd>⌘1</kbd> to <kbd>⌘9</kbd> |
