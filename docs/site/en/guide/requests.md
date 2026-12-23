# Requests and Saving

## Collections, folders, and requests

Create a collection with `New collection` in the `Collection menu` (⋯), then add requests with `+`. Collections and folders can be collapsed or expanded, and you can switch the active collection from the selector next to the collection title.

The request editor provides these tabs:

| Tab | Purpose |
| --- | --- |
| Params | URL query parameters |
| Headers | Request headers |
| Body | String, form-urlencoded, or multipart body |
| Auth | Bearer / Basic authentication |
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

**Reconnect automatically** in the Settings tab is on by default. SSE stops with an error if the server answers the first connection with an HTTP error (for example, 404) or the response is not `text/event-stream`.

Once connected, SSE reconnects after a drop, sending `Last-Event-ID` and using the interval the server sends in `retry`. If a reconnect gets 5xx or 429, it retries at growing intervals of up to 60 seconds. Other 4xx responses stop it.

One event or message can be up to 1MB. The screen keeps the latest 300 events.

Collection Interceptors do not run on SSE or WebSocket connections. These requests cannot be added to a Ride, which takes HTTP requests only.

## Saving and tabs

<kbd>Cmd</kbd> + <kbd>S</kbd> saves the open request, and <kbd>Shift</kbd> + <kbd>Cmd</kbd> + <kbd>S</kbd> saves the whole workspace. The workspace is encrypted and stays on this Mac.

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
