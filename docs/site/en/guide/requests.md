# Requests and Saving

## Collections, folders, and requests

Create a collection with `+` in the sidebar and add requests to it. Collections and folders can be collapsed or expanded, and you can switch the active collection from the selector next to the collection title.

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

Request URLs must be absolute `http://` or `https://` addresses. Free Rider resolves variables such as <code v-pre>{{BASE_URL}}</code> before validating the URL.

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
- Total multipart file size must be **50MB or less** per request.
- For multipart requests, Free Rider removes `Content-Type` so the runtime can attach the correct boundary through `FormData`.
- If a file slot can no longer be resolved, select the file again.

### Form URL Encoded

Choose **Form URL Encoded** as the Body type to edit the body as a key/value table. Enter raw values; at send time Free Rider substitutes variables and then encodes the fields as `application/x-www-form-urlencoded`, so Base64 values containing `+`, `/`, `=` as well as `&`, spaces, and non-ASCII text arrive unchanged on the server.

- Unless you set a `Content-Type` header yourself, `application/x-www-form-urlencoded` is added automatically. A header you set (for example with a `charset`) is used as-is.
- Unchecked rows are not sent. GET/HEAD requests get neither a body nor the automatic header.
- Form rows are stored in the request's `form` field; the existing `body` string is left untouched.

## Auth

Auth can be inherited from collection, folder, and request scopes. Auth explicitly set on a request takes precedence over parent scopes.

### Bearer

```text
Bearer {{accessToken}}
```

### Basic

Free Rider combines the username and password and creates a Base64 Basic Authorization header. Variables can also be used in Auth values.

## Saving and tabs

Save to the encrypted local workspace with the save button or <kbd>Cmd</kbd> + <kbd>S</kbd>.

When closing a modified tab, you can choose save / discard / cancel. The tab context menu can close the current tab, other tabs, saved tabs, or all tabs.

A collection can be deleted from its menu. After you delete the last one, Free Rider offers to create a new collection or import a file.

### Delete a folder

**폴더 삭제** (Delete folder) in the folder menu removes only the folder. Its requests and subfolders are kept and move up one level. Variables, headers, and auth set on the folder are deleted with it, so check whether the moved requests relied on them. If a folder with the same name already exists at the destination, nothing is deleted and Free Rider asks you to rename it first.

### Export a collection

**컬렉션 내보내기** (Export collection) in the collection menu saves a collection to a file you can share. Environment variables are included by name only, without values. Secrets typed directly into a request's Auth, Headers, Params, Vars, or Form are blanked too, and the dialog lists them before you export. The values in the app do not change. To include them, select **비밀값도 그대로 넣기** (Include secret values).

Values written directly in URLs, Bodies, Interceptor code, or Mock response bodies are exported as they are, so replace them with variables such as <code v-pre>{{TOKEN}}</code> first. Saving to a Git repository follows the [same rules](./git.md#values-excluded-from-shared-files).

## Responses and console

The Body tab of the response area displays the server response. If no response arrives, the same place shows **응답을 받지 못했습니다** (No response received) with the reason, and **콘솔 보기** (Open console) opens the details. If the response arrived but an Interceptor failed, the error appears above the response. A request you cancel is shown as **취소됨** (Cancelled), not as a failure.

Script logs appear in the console tab. Free Rider reads response bodies up to **10MB**.

The network timeout is **30 seconds**. HTTP redirects are not followed automatically and are treated as errors.
