"use strict";

const { tr } = require("../../i18n.mjs");

// The three jobs people hand to an agent, as MCP prompts. Titles follow the
// app's language because a person picks them; the text is for the model.
const RULES = `Rules for working with Free Rider:
- Ids come from the list tools. Never guess them.
- Values shown as [REDACTED] or {{NAME}} are hidden on purpose. Do not try to reveal them. Use {{NAME}} in requests.
- If a tool says approval is needed in the app, tell the user to look at Free Rider, then retry. If the user refused, stop and ask.
- If a tool says there are unsaved changes, ask the user to press Save all in Free Rider.
- Answer in the user's language and keep it short.`;

const PROMPTS = {
  diagnose_request: {
    title: () => tr("실패한 요청의 원인 찾기"),
    description: () => tr("요청, 응답, 명세를 보고 원인과 고친 요청을 제안해요. 원하면 저장해요."),
    arguments: [
      ["request", () => tr("요청 이름이나 주소의 일부. 비우면 가장 최근에 실패한 요청을 봐요.")],
      ["collection", () => tr("컬렉션 이름. 비우면 알아서 찾아요.")],
    ],
    text: ({ request, collection }) => `Find out why an API request in Free Rider fails, and propose a fixed request.
Request: ${request || "(not given: use the most recent failed one from list_network_history)"}
Collection: ${collection || "(not given: find it with list_collections)"}

Steps:
1. Find the request (list_collections, list_requests, or list_network_history for failures).
2. Read it with get_request. usedVariables shows which variables it needs and which are missing or switched off. Read get_last_response for the status, body, script logs and specCheck. If nothing is recorded, send it once with send_request, unless it changes data (POST, PUT, PATCH, DELETE); ask before sending those.
3. Compare the request with the OpenAPI fields in get_request (parameters, requestBody, responses), the error body and the script logs. If you are inside the server's repository, read the handler too.
4. Decide on one cause and say what the evidence is. If the evidence is not enough, say what is missing.
5. Try the fix without saving: send_request with overrides. Ask first when it changes data that is not local test data.
6. Show the user what to change, before and after. Save with set_request only after the user agrees, then send it once more to confirm.
If the server is wrong rather than the request, say so and do not change the request to hide it.`,
  },
  build_ride: {
    title: () => tr("말로 Ride 만들기"),
    description: () => tr("하고 싶은 흐름을 말하면 요청 순서와 변수 연결까지 코스로 만들어요."),
    arguments: [
      ["goal", () => tr("하고 싶은 흐름. 예: 가입하고 로그인해서 주문까지"), true],
      ["collection", () => tr("컬렉션 이름. 비우면 알아서 찾아요.")],
    ],
    text: ({ goal, collection }) => `Build a Free Rider Course (an ordered list of saved requests that runs as a Ride) for this goal:
${goal}
Collection: ${collection || "(not given: find the one that fits with list_collections)"}

Steps:
1. Read list_requests, get_request for the candidates, and list_environments. Pick the requests and their order. Create what is missing with set_request.
2. Connect the steps with variables. In the request that returns a value, set extract, for example {"accessToken":"$.data.accessToken"}. In later requests use {{accessToken}} in the url, headers, body or authConfig. extract only runs on 2xx responses. Check the field path against the OpenAPI responses or a real response.
3. A later step must not depend on a value nobody sets. When a flow creates something unique, such as an email, a fixed value fails the second time: use the time in the value (set it in the environment) or tell the user.
4. Save the order with set_course, with stopOnFailure true.
5. Run it with ride_course when the server is local or a test server. Otherwise ask first. Read each step: status, savedVariables, specCheck and error. Fix and run again until every step passes, or explain what blocks it.
6. Tell the user the order, which value goes from which step to which, and the result.`,
  },
  collection_from_code: {
    title: () => tr("서버 코드로 컬렉션 만들기"),
    description: () => tr("서버 코드를 읽어 요청, 폴더, 응답 명세가 있는 컬렉션을 만들어요."),
    arguments: [
      ["path", () => tr("서버 코드가 있는 폴더. 비우면 지금 폴더를 봐요.")],
      ["collection", () => tr("새 컬렉션 이름. 비우면 프로젝트 이름을 써요.")],
    ],
    text: ({ path, collection }) => `Read the server code and build a Free Rider collection from it.
Code: ${path || "the current working directory"}
Collection title: ${collection || "use the project's name"}

Steps:
1. Find every route in the code: method, path, path and query parameters, request body fields, auth, and the response of each status the handler can return. Use the code, not guesses. If the repository already has an OpenAPI document, use that.
2. Find the local address (port) the server listens on, and create the collection with set_collection (title, baseUrl). If one with this title exists, ask before changing it.
3. Write one OpenAPI 3.0 JSON document for all routes: summary (a short request name), tags (the folder), parameters, requestBody with example values that work, responses with schemas including error responses, and security for routes that need a login. Pass it as document to review_openapi, then apply_openapi_review with selectedIds ["*"].
4. Fix what OpenAPI cannot say. Requests with security in the document send "Bearer {{token}}", so on the login request set extract with that name, for example {"token":"$.data.accessToken"}, using set_request. If the API wants another kind of auth, set authConfig on those requests. A path parameter keeps its example in query: to use an id from an earlier response, extract it and put {{name}} there. Put secrets in environment variables and leave their value for the user.
5. If the server is running locally, send the safe GET requests and run check_responses to see whether the document matches the real server. Correct the document, not the server.
6. Tell the user how many requests you made, in which folders, what you could not work out from the code, and what they need to fill in.`,
  },
};

function promptList() {
  return Object.entries(PROMPTS).map(([name, prompt]) => ({
    name,
    title: prompt.title(),
    description: prompt.description(),
    arguments: prompt.arguments.map(([key, description, required]) => ({ name: key, description: description(), required: required === true })),
  }));
}
function getPrompt(name, args = {}) {
  const prompt = Object.hasOwn(PROMPTS, name) ? PROMPTS[name] : null;
  if (!prompt) throw Error(`Unknown prompt: ${name}. Available: ${Object.keys(PROMPTS).join(", ")}.`);
  const values = {};
  for (const [key, , required] of prompt.arguments) {
    const value = typeof args?.[key] === "string" ? args[key].trim() : "";
    if (required && !value) throw Error(`${name} needs the argument ${key}.`);
    values[key] = value;
  }
  return {
    description: prompt.description(),
    messages: [{ role: "user", content: { type: "text", text: `${prompt.text(values)}\n\n${RULES}` } }],
  };
}

const GUIDE_URI = "free-rider://guide";
const GUIDE = `# Free Rider reference for agents

## Variables
Write {{name}} in a url, header, param, body or auth field. Names are case-sensitive.
When a name exists in several places, the later one wins: collection and folder vars, environment, request vars, values captured while running.
Path parameters are written as {{id}} in the url, with a row named id in query.

## Passing a value to the next request
Set extract on the request that returns it: {"accessToken":"$.data.accessToken","firstId":"$.items[0].id"}.
It runs on 2xx responses. The value stays for the same collection and environment until the app closes.

## Requests
- query, headers, vars and form are rows: [{"key":"page","value":"1","enabled":true}].
- bodyType is json, text, none, form-urlencoded (rows in form) or multipart. Files for multipart are picked by the user in the app.
- authConfig: {"type":"inherit"} takes the folder's or collection's auth. A request made from a spec that asks for auth sends "Bearer {{token}}" until you set authConfig.
- OAuth 2.0: {"type":"oauth2","grantType":"client_credentials","tokenUrl":"...","clientId":"...","password":"{{CLIENT_SECRET}}","scope":"..."}; password is the client secret. grantType authorization_code (always with PKCE) also needs authUrl. Set it on the collection or a folder so requests share one token.
  The app gets, renews and sends the token; you never see it. get_request shows its state in oauthToken. When a login is needed, send_request asks the user, the login opens in their browser, and you send again after they have finished.

## Scripts (collection interceptors)
Plain JavaScript function bodies. before runs right before sending, after runs once the response is in.
- req.method, req.url, req.body, req.headers.get/set/delete
- res.status, res.headers.get, res.text(), res.json() (after only)
- ctx.env.get("KEY"), ctx.vars.get/set/delete("KEY"), ctx.log(...)
No network, files or modules. Changing a script asks the user in the app, because scripts can read secret values.

## Mock rules
{"method":"GET","path":"/users/{id}","mode":"mock","status":200,"responseMode":"custom","contentType":"application/json","body":"{\\"id\\":1}"}
- mode: mock answers itself, proxy passes the call to the upstream.
- responseMode: generated (from the OpenAPI schema), example (from the spec), custom (body is JSON text).
- when: {"query":{},"headers":{},"body":{}} answers only matching calls. scenarioId ties the rule to a scenario.
- delayMs 0-30000. fault: none, timeout or disconnect.

## Hidden values
[REDACTED] and {{NAME}} in results stand for secrets. Leave such a field out when saving, and the saved value stays.
Track records of earlier versions come without bodies and header values, because they do not say what was secret. Send the request again to see them.
Values shorter than 6 characters and plain numbers are only hidden when the variable's name, or the field's name in the response, looks secret.

## When the user is asked in the app
Every time: deleting, committing, changing scripts, and changing where an existing request goes (its URL, a variable in it, the chosen environment, or the addresses of its OAuth login), and opening an OAuth login in the user's browser.
Once per server: sending to a server the user has not sent to or allowed in this collection, with or without a secret. This includes Courses, SSE, WebSocket, the Mock upstream, spec URLs and OAuth token addresses.
Replacing something the user made is asked too, and the user can allow that kind until the app closes. This includes renaming an environment and changing the headers or auth their requests inherit from a folder. What you made yourself is not asked, until the user edits it. Reading, creating and sending to known servers are not asked.
To ask less often, make related changes in one call and use {{baseUrl}} instead of other addresses.
`;

module.exports = { GUIDE, GUIDE_URI, getPrompt, promptList };
