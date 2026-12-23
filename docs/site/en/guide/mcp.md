# MCP Server

While Free Rider is open, AI tools such as Claude Code, Codex and Cursor can read your collections, create and send requests, and run Rides and the Mock Server. The app does not run any AI itself. You connect the tool you already use.

MCP opens on this computer only and refuses web pages. Secrets such as Auth, environment values and cookies are hidden. Deleting, committing, sending many requests at once and sending to a server for the first time are asked in the app first.

## Turn it on and off {#on-off}

MCP is **on from the start**. The app says so once, at the bottom right of the window.

- To turn it off or on, click **MCP on** at the bottom right and change **Turn on MCP**. **Settings** and [quick find](./requests.md#quick-find) also have **Open MCP**.
- Once you turn it off, it stays off until you turn it on again, also after a restart or an update.
- Address: `http://127.0.0.1:48173/mcp`

If it says **MCP not running**, click it to see why. Usually another program uses port 48173, or a second Free Rider is open. Close that program and click **Try again**. The rest of the app works even when MCP does not start.

## Connect an AI tool {#connect}

Pick your tool on the app's MCP screen and click **Copy**, or add it yourself.

**Claude Code**: run this once in a terminal.

```sh
claude mcp add --transport http --scope user free-rider http://127.0.0.1:48173/mcp
```

**Codex**: run this once in a terminal.

```sh
codex mcp add free-rider --url http://127.0.0.1:48173/mcp
```

**Cursor**: add this to `~/.cursor/mcp.json`.

```json
{ "mcpServers": { "free-rider": { "url": "http://127.0.0.1:48173/mcp" } } }
```

**VS Code**: add this to `.vscode/mcp.json`.

```json
{ "servers": { "free-rider": { "type": "http", "url": "http://127.0.0.1:48173/mcp" } } }
```

For other tools, add the address above as a Streamable HTTP server. To let an AI set up the connection, give it this prompt.

<McpHandoffPrompt locale="en" />

::: tip Check where the AI tool runs
Free Rider MCP listens only on `127.0.0.1`. If the tool runs in a VM, a container or on a remote server, its `127.0.0.1` is not this computer, so it cannot connect.
:::

## Three jobs to start with {#prompts}

Three common jobs come as MCP prompts. In Claude Code, type `/` and pick one. Asking in your own words works too.

- **`diagnose_request` · Find why a request failed**: looks at the request, response, script logs and OpenAPI spec. It tries a fixed request without saving, then saves it if you want. Leave the name empty to use the most recent failure.
- **`build_ride` · Build a Ride from words**: say "sign up, log in, then order". It picks the order, passes response values on as variables, and runs it to check.
- **`collection_from_code` · Make a collection from server code**: run it in the server's folder. It reads routes, bodies, auth and responses and builds a collection.

## What the app asks you first {#approval}

Reading, creating and sending to a server you already use are not asked. Neither is an AI tool changing something an AI tool made. For the following, a window opens in the app and nothing happens until you allow it.

- **Asked every time**: deleting, Git commits, [sending a request many times at once](#concurrent), changing scripts, changing where an existing request goes, and opening an OAuth login. This includes changing a variable or choosing another environment when that changes the address. The window shows the address before and after.
- **Asked once per server**: sending to a server that you have not sent to or allowed in this collection. It is asked even when no secret is sent. Requests, Rides, SSE, WebSocket, the Mock Server's upstream, spec URLs and OAuth token addresses all follow this rule.
- **Changing something you made**: requests, the order of a course, names and values of environments, settings of collections and folders, Mock rules and the OpenAPI link. This includes moving a request or filling in a folder's settings when that changes the headers or auth a request inherits. You can choose not to be asked about that kind until the app closes. A change of address is still asked.

Once you edit and save something an AI tool made, it is treated like something you made. The same goes for everything after the app restarts.

Names and descriptions of requests, filling in empty fields, names and options of courses, and names of Mock scenarios are changed without asking. **Undo** takes all of these back.

The window shows the real address with every variable filled in. For a request that goes through the app's Mock Server, it shows the server behind it.

No answer within 50 seconds counts as a refusal. The AI tool is told that approval is needed in the app, so it does not hang.

**Recent activity** on the MCP screen lists what AI tools did, and **Undo** takes a change back. The list is cleared when the app closes.

AI tools cannot save while the app has unsaved edits. Click **Save all** first. What they change appears in the open window right away. If you are typing at the moment an AI tool saves, what you typed stays and only the other items it changed are merged in.

### Requests you send yourself {#own-requests}

- A value that an AI tool's request saved with `extract` does not replace a variable that already has a value. It is used only for names that had none.
- If you send a request to a new server in a collection an AI tool changed, the app checks that address with you once before sending. This includes **Compare with another environment**. If you refuse, nothing is sent and nothing is added to the comparison.

## Secrets {#secrets}

- Auth, cookies, tokens, API keys and password fields are sent as `[REDACTED]`. For an OAuth token, only its state and expiry are shown.
- Environment values and values captured from responses are replaced by <code v-pre>{{NAME}}</code>, also inside bodies, logs and errors. Values that were encoded for a URL, a form or Basic Auth are found too. No tool reads environment values; only their names are visible.
- Each Track record keeps which secrets it used, so they stay hidden after a restart or after you change a value. Records of earlier versions do not say what was secret, so their bodies, header values and similar content are left out. Send the request again to see them.
- Git diffs hide anything that could be a secret. This can also hide values that are not.
- Saving something that still contains `[REDACTED]` keeps the original value.
- You can see the original values in the app, in Track and Environments.
- When all secrets together come close to 1 MB, the app cannot look for them all. It then sends nothing instead of sending text that was not checked. Remove very long environment values and restart the app.

These are not covered:

- When a script or server changes the form of a secret, such as reversing or hashing it, the app cannot recognise it. That is why an AI tool changing a script shows you the code and asks every time.
- Values shorter than 6 characters and plain numbers are hidden only when the variable's name, or the name of the field in the response, contains a word like `token` or `password`.
- An AI tool that guesses a whole secret can find out that it was right. It cannot find out that part of a guess was right, except for about one character each time the app restarts after it saved its guesses.
- Server addresses are not hidden.
- Once you allow a server, AI tools can send any value to it. Allow only servers you trust.
- MCP has no password. Other programs on this computer, and other people using it, can connect too. On a shared computer, turn it off when you do not need it.

## Tools {#tools}

Existing names and inputs have not changed, so tools you connected before keep working.

### Collections, folders and environments

| Tool | What it does |
| --- | --- |
| `list_collections` | List collections, environment names and whether an OpenAPI spec is linked |
| `get_collection` | Read a collection's description, folders and shared headers, vars and auth |
| `set_collection` | Create or change a collection |
| `set_folder` | Create, change, rename or move a folder |
| `list_environments` | List environments, variable names and whether each has a value. Values are not sent |
| `set_environment` | Create or select an environment, set values, switch variables on and off |
| `export_collection` | Return the same file as the app's export, without secrets |
| `delete_item` | Delete a request, folder, environment, variable or collection. Always asked |

### Requests and responses

| Tool | What it does |
| --- | --- |
| `list_requests` | List and search requests |
| `get_request` | Read a request, with the variables it uses or misses and the spec's parameters and responses |
| `set_request` | Create (omit `requestId`), change or move a request |
| `import_curl` | Create a request from a cURL command |
| `send_request` | Send a request. `overrides` changes it for one send without saving. SSE and WebSocket listen for a set time |
| `send_concurrent` | Send one request [many times at once](#concurrent). Asks every time |
| `get_concurrent_result` / `stop_concurrent` | Read the result, or one whole response of it / stop it |
| `get_last_response` | Read the last response, script logs and spec check without sending again |
| `check_responses` | Compare recorded responses with the OpenAPI spec. Lists the requests it could not check within 20 seconds |
| `list_network_history` | List recent requests in Track. `failed` shows failures only |
| `get_network_entry` | Read one Track entry in full |
| `get_collection_interceptors` / `set_collection_interceptors` | Read / change the collection's scripts. Changing is always asked |

### Ride

| Tool | What it does |
| --- | --- |
| `list_courses` / `get_course` | List courses / read the steps and what each one extracts |
| `set_course` | Create or change a course from an ordered list of requests |
| `delete_course` | Delete a course. Always asked |
| `ride_course` | Run a course. Each step returns status, saved variable names, logs, spec check and the start of the body |

### OpenAPI

| Tool | What it does |
| --- | --- |
| `get_openapi_spec` | Read the linked spec and its operations |
| `set_openapi_source` / `unlink_openapi` | Link a spec URL / unlink it. Saved requests stay |
| `review_openapi` | Compare saved requests with the linked spec, or with one passed in `document`. Changes nothing |
| `apply_openapi_review` | Apply the changes you select. `["*"]` takes all |

### Mock Server

| Tool | What it does |
| --- | --- |
| `get_mock_server` / `list_mock_rules` | Read status and scenarios / list rules |
| `start_mock_server` / `stop_mock_server` | Start with the saved settings / stop |
| `select_mock_scenario` | Pick the scenario of the running server |
| `set_mock_scenario` / `delete_mock_scenario` | Create or rename / delete a scenario |
| `set_mock_rule` / `delete_mock_rule` | Create or change / delete a rule |
| `create_mock_from_history` | Make a Mock rule from a real response |

### Git

| Tool | What it does |
| --- | --- |
| `get_git_status` | Read the branch, changed files, recent commits and diff |
| `commit_collection` | Commit the collection file only. Always asked. Never pushes |

Anything that needs a file picker (a local spec file, linking `.env`, attachments) and clearing cookies stay in the app.

The resource `free-rider://guide` explains variables, extracting values, scripts and Mock rules. AI tools read it when they need it.

## Create and change requests {#requests}

Pass only what you want to change to `set_request`. Everything you leave out stays. Omit `requestId` to create a request.

```json
{
  "collectionId": "collection-1",
  "name": "Log in",
  "group": "users",
  "method": "POST",
  "url": "{{baseUrl}}/login",
  "body": "{\"email\":\"{{EMAIL}}\",\"password\":\"{{PASSWORD}}\"}",
  "extract": { "accessToken": "$.data.accessToken" }
}
```

- Params, Headers, Vars, `form` and `extract` replace the whole field. `authConfig`, `sse` and `websocket` merge what you pass.
- Put raw values in `form`, not encoded ones. The app encodes them when it sends.
- Use an extracted value in later requests as <code v-pre>{{accessToken}}</code>. Values are extracted from 2xx responses only.
- An unknown `requestId` returns `Request not found` instead of creating a request.

To try something without saving, use `overrides` in `send_request`.

```json
{
  "collectionId": "collection-1",
  "requestId": "request-1",
  "overrides": { "body": "{\"quantity\":2}" }
}
```

## Send at the same time {#concurrent}

`send_concurrent` sends [concurrent requests](./concurrent-requests.md). You can ask for something like "check whether this coupon can be used twice at the same moment".

```json
{
  "collectionId": "collection-1",
  "requestId": "use-coupon",
  "concurrency": 10,
  "expect": { "target": "2xx", "op": "exactly", "count": 1 },
  "data": [{ "token": "user-1-token" }, { "token": "user-2-token" }]
}
```

- Every time, the app shows the method, address and count and asks you. This question cannot be turned off. If the server is new to the collection, the same window says so.
- `mode` is `race` (the default), which sends all at once, or `steady`, which keeps sending. With `steady`, `total` sets how many in all.
- It returns counts per status code, groups of equal bodies, times, and whether it passed. If it takes long, it answers early and `get_concurrent_result` reads the rest. Pass `number` to see one whole request and response.
- If it needs an OAuth 2.0 token, one is fetched first and shared by all. The same window shows the address it comes from.
- Secrets are hidden as in every other tool. AI tools cannot read the results of concurrent requests you sent in the app yourself.
- Turning MCP off also stops concurrent requests an AI tool is sending.

## Build a Ride {#build-ride}

Pass request ids in order to `set_course`, then call `ride_course` with the `courseId` it returns. The same request may appear more than once.

```json
{
  "collectionId": "collection-1",
  "name": "Sign up and order",
  "requestIds": ["signup", "login", "order"],
  "stopOnFailure": true
}
```

`mockScenarioId` uses that Mock scenario for the length of the run, and `useMockProxy` sends the run through the Mock Server that is running. See [Ride](/en/guide/collection-runner) and [Mock Server](/en/guide/mock-server).

## Fill a collection from OpenAPI {#from-openapi}

`review_openapi` only compares. `apply_openapi_review` applies what you select.

```json
{
  "reviewId": "review-id",
  "selectedIds": ["GET /users", "POST /users"],
  "resolutions": [
    { "requestId": "GET /users", "field": "description", "choice": "incoming" }
  ]
}
```

- Without a spec URL, pass JSON or YAML text in `document`. This is how a collection is made from server code.
- `conflict: true` marks a field where your edit and the new spec differ. Choose `local` (the saved value) or `incoming` (the spec's).
- A `reviewId` works for 10 minutes. If the collection changes meanwhile, review again.
- You can undo a sync on the app's OpenAPI screen.
- MCP does not use spec credentials typed into the app. Review such a spec in the app, or set up the [Swagger environment variables](./openapi-sync.md#configure-viewup-swagger-for-the-app-and-mcp).

## Protocol {#protocol}

The server supports the 2026-07-28 MCP protocol and older clients that start with `initialize`. It is stateless Streamable HTTP with JSON responses.

Requests whose `Host` is not `127.0.0.1` or `localhost`, or that carry another `Origin`, get a 403. MCP tools that run inside a browser therefore cannot connect.
