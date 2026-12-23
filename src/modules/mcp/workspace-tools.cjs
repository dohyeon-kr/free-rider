"use strict";

const { randomUUID } = require("node:crypto");
const { tr } = require("../../i18n.mjs");
const { AUTH_FIELDS, GRANTS, mergeAuth } = require("../auth/config.mjs");
const { parseCurl } = require("../curl/index.mjs");
const { isOff, setOff } = require("../env/active.mjs");
const { directSecrets, shareCollection } = require("../workspace/share.mjs");
const { collection: newCollection, request: newRequest } = require("../../ui/model.js");
const { folderContents, removeFolder } = require("../../ui/folders.mjs");
const { short } = require("./approvals.cjs");
const { REDACTED, hiddenValue, plainAddress, redactBody, redactHeaders, redactUrl, redactScript, redactSettings, restoreSettings, sensitiveField } = require("./redact.cjs");

const id = { type: "string" };
const rows = (description) => ({
  anyOf: [
    { type: "array", items: { type: "object", properties: { key: id, value: id, enabled: { type: "boolean" } }, required: ["key"] } },
    { type: "object" },
  ],
  description,
});
const AUTH_TYPES = ["inherit", "none", "bearer", "basic", "oauth2"];
const AUTH_HINT = 'Example: {"type":"bearer","token":"{{accessToken}}"}, {"type":"basic","username":"...","password":"{{PASSWORD}}"}, {"type":"none"} or {"type":"inherit"}. ' +
  'OAuth 2.0: {"type":"oauth2","grantType":"authorization_code","authUrl":"https://...","tokenUrl":"https://...","clientId":"...","password":"{{CLIENT_SECRET}}","scope":"..."} or grantType client_credentials without authUrl. ' +
  "There, password is the client secret (leave it out for a public client), and callbackUrl, audience and clientAuth (header or body) are optional. The app gets, renews and sends the token itself. Use {{VARIABLES}} for secrets.";
const authConfig = {
  type: "object",
  description: AUTH_HINT,
  properties: { ...Object.fromEntries(AUTH_FIELDS.map((name) => [name, id])), type: { type: "string", enum: AUTH_TYPES },
    grantType: { type: "string", enum: GRANTS }, clientAuth: { type: "string", enum: ["header", "body"] } },
};
// What an agent wants to change in an authConfig, checked. A field with another
// name would be kept and never used, and nothing would hide a secret in it.
function authPatch(value, current) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("authConfig must be an object.");
  const type = value.type ?? current?.type;
  if ((value.type !== undefined || current) && !AUTH_TYPES.includes(type)) throw Error(`authConfig.type must be one of ${AUTH_TYPES.join(", ")}.`);
  for (const [name, item] of Object.entries(value)) {
    if (!AUTH_FIELDS.includes(name)) throw Error(`Unknown authConfig field: ${name}. It takes ${AUTH_FIELDS.join(", ")}. For oauth2, password is the client secret, and tokens are kept by the app.`);
    if (typeof item !== "string") throw Error(`authConfig.${name} must be a string.`);
  }
  for (const [name, allowed] of [["grantType", GRANTS], ["clientAuth", ["header", "body"]]])
    if (value[name] !== undefined && !allowed.includes(value[name])) throw Error(`authConfig.${name} must be one of ${allowed.join(", ")}.`);
  return structuredClone(value);
}
const DELETE_TYPES = ["request", "folder", "environment", "variable", "collection"];

function workspaceToolDefinitions() {
  return [
    {
      name: "get_collection",
      description: "Read a collection's own settings: description, folders, and the headers, vars and auth that its requests inherit. Use list_requests for the requests. Secret values are hidden as [REDACTED].",
      inputSchema: { type: "object", properties: { collectionId: id }, required: ["collectionId"], additionalProperties: false },
    },
    {
      name: "set_collection",
      description: "Create a collection (omit collectionId) or change one. A new collection has one environment named Local with a baseUrl variable, so write request URLs as {{baseUrl}}/path. Omitted fields stay as they are; headers and vars replace the whole list.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: id, title: id, description: id,
          baseUrl: { type: "string", description: "Only when creating: the value of baseUrl in the Local environment, such as http://localhost:3000." },
          headers: rows("Headers every request in the collection inherits."),
          vars: rows("Default variables. An environment variable of the same name wins."),
          authConfig,
        },
        additionalProperties: false,
      },
    },
    {
      name: "set_folder",
      description: "Create a folder, change the headers, vars and auth its requests inherit, or rename and move it with newPath. Paths use slashes, such as users/admin. To move one request, use set_request with group.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: id, path: { type: "string", description: "Folder path, such as users/admin." },
          newPath: { type: "string", description: "Rename or move the folder with everything in it." },
          headers: rows("Headers requests in this folder inherit."), vars: rows("Variables for requests in this folder."), authConfig,
        },
        required: ["collectionId", "path"],
        additionalProperties: false,
      },
    },
    {
      name: "list_environments",
      description: "List a collection's environments and their variable names, whether each is on, has a value or looks secret, and the names of values captured from responses. Values are never returned; use {{NAME}} in requests instead.",
      inputSchema: { type: "object", properties: { collectionId: id }, required: ["collectionId"], additionalProperties: false },
    },
    {
      name: "set_environment",
      description: "Create an environment (omit environmentId) or change one: rename it, select it, set variable values, or switch variables on and off. Variables that are not listed stay as they are. Values cannot be read back. Renaming the user's environment, replacing or switching off a value they already had, or selecting another environment asks the user in the app and shows the change.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: id, environmentId: id, name: id,
          select: { type: "boolean", description: "Use this environment for the collection from now on." },
          variables: {
            type: "array",
            items: {
              type: "object",
              properties: { name: id, value: id, enabled: { type: "boolean", description: "false keeps the value but requests do not use it." } },
              required: ["name"], additionalProperties: false,
            },
          },
        },
        required: ["collectionId"],
        additionalProperties: false,
      },
    },
    {
      name: "import_curl",
      description: "Create a saved request from a cURL command. Nothing is sent and no shell runs. Move tokens it contains into variables afterwards.",
      inputSchema: {
        type: "object",
        properties: { collectionId: id, curl: { type: "string", description: "The whole command, starting with curl." }, name: id, group: { type: "string", description: "Folder path." } },
        required: ["collectionId", "curl"],
        additionalProperties: false,
      },
    },
    {
      name: "delete_item",
      description: "Delete a request, folder, environment, environment variable or whole collection. The user is asked in the app every time. Deleting a folder keeps its requests and moves them one level up.",
      inputSchema: {
        type: "object",
        properties: {
          collectionId: id, type: { type: "string", enum: DELETE_TYPES },
          id: { type: "string", description: "The request id, folder path, environment id or variable name. Omit it for a collection." },
          environmentId: { type: "string", description: "Only for a variable: the environment it belongs to." },
        },
        required: ["collectionId", "type"],
        additionalProperties: false,
      },
    },
    {
      name: "export_collection",
      description: "Return a collection as the same JSON file the app exports, for saving or sharing. Environment values are left out, and secrets typed into Auth, headers, params or bodies are emptied or hidden.",
      inputSchema: { type: "object", properties: { collectionId: id }, required: ["collectionId"], additionalProperties: false },
    },
  ];
}

const text = (value, name) => {
  if (typeof value !== "string" || !value.trim()) throw Error(`${name} must be a non-empty string.`);
  return value.trim();
};
function folderPath(value, name) {
  const path = text(value, name).replace(/^\/+|\/+$/g, "");
  if (!path || path.split("/").some((part) => !part.trim())) throw Error(`${name} must be a folder path such as users/admin.`);
  return path;
}
const inside = (value, path) => value === path || String(value || "").startsWith(path + "/");
const rowList = (value) => Array.isArray(value) ? value
  : Object.entries(value || {}).map(([key, item]) => ({ key, value: String(item ?? ""), enabled: true }));

// Headers, vars and auth of a collection or folder.
function applySettings(target, args) {
  const patch = {};
  for (const kind of ["headers", "vars"])
    if (args[kind] !== undefined) {
      if (!args[kind] || typeof args[kind] !== "object") throw Error(`${kind} must be an array of {key, value} or an object.`);
      patch[kind] = rowList(structuredClone(args[kind])).map((row) => {
        if (!row || typeof row.key !== "string") throw Error(`${kind} rows need a key.`);
        return { key: row.key, value: String(row.value ?? ""), enabled: row.enabled !== false };
      });
    }
  if (args.authConfig !== undefined) {
    patch.authConfig = authPatch(args.authConfig, target.authConfig || {});
  }
  restoreSettings(patch, target);
  if (patch.authConfig) patch.authConfig = mergeAuth(target.authConfig, patch.authConfig);
  const replaced = Object.keys(patch).filter((name) => {
    const old = target[name];
    const filled = name === "authConfig" ? !["none", "inherit", undefined].includes(old?.type) : rowList(old).length > 0;
    return filled && JSON.stringify(old) !== JSON.stringify(patch[name]);
  });
  Object.assign(target, patch);
  return replaced;
}

function createWorkspaceTools({ workspace, collectionById, requestById, save, assertSaved, created, changeText, mask, capturedValues, syncMock, target = () => {} }) {
  const environmentById = (col, environmentId) => {
    const found = (col.environments || []).find((item) => item.id === environmentId);
    if (!found) throw Error(`Environment not found: ${environmentId}. Use list_environments.`);
    return found;
  };
  const selectedId = (state, col) => {
    const wanted = state.selectedEnvironments?.[col.id];
    const list = col.environments || [];
    return (list.find((item) => item.id === wanted) || list.find((item) => item.id === col.defaultEnvironment) || list[0])?.id;
  };
  function environmentView(state, col, environment) {
    return {
      id: environment.id,
      name: environment.name,
      selected: environment.id === selectedId(state, col),
      linkedFile: !!environment.file,
      variables: Object.entries(environment.values || {}).map(([name, value]) => ({
        name,
        enabled: !isOff(environment, name),
        hasValue: String(value ?? "") !== "",
        looksSecret: sensitiveField(name, value),
      })),
      capturedFromResponses: [...new Set(capturedValues()
        .filter((item) => item.scope === `${col.id}:${environment.id}`).map((item) => item.name))],
    };
  }
  function collectionView(state, col) {
    const paths = new Set((col.folders || []).map((folder) => folder.path));
    for (const request of col.requests || []) if (request.group) paths.add(request.group);
    const own = redactSettings({ headers: col.headers || [], vars: col.vars || [], authConfig: col.authConfig || { type: "none" } });
    return {
      id: col.id,
      title: col.title,
      description: col.description || "",
      ...own,
      folders: [...paths].sort().map((path) => {
        const folder = (col.folders || []).find((item) => item.path === path);
        return {
          path,
          requestCount: (col.requests || []).filter((request) => request.group === path).length,
          ...(folder ? redactSettings({ headers: folder.headers || [], vars: folder.vars || [], authConfig: folder.authConfig || { type: "inherit" } }) : {}),
        };
      }),
      requestCount: (col.requests || []).length,
      environments: (col.environments || []).map(({ id, name }) => ({ id, name, selected: id === selectedId(state, col) })),
    };
  }

  const tools = {
    async get_collection(args) {
      const state = await workspace();
      return collectionView(state, collectionById(state, text(args.collectionId, "collectionId")));
    },

    async set_collection(args) {
      assertSaved();
      const state = await workspace();
      let col, question = null;
      if (args.collectionId === undefined) {
        if (args.title === undefined) throw Error("title is required to create a collection. To change one, pass collectionId.");
        col = newCollection(text(args.title, "title"));
        if (args.baseUrl !== undefined) {
          if (!plainAddress(args.baseUrl)) throw Error("baseUrl must be an http(s) address such as http://localhost:3000, without a login or query.");
          col.environments[0].values.baseUrl = args.baseUrl.replace(/\/+$/, "");
        }
        if (args.description !== undefined) col.description = String(args.description);
        applySettings(col, args);
        state.collections.push(col);
        created.add("collection", col, col);
        created.add("environment", col, col.environments[0]);
      } else {
        if (args.baseUrl !== undefined) throw Error("baseUrl only works when creating a collection. Use set_environment to change it.");
        col = collectionById(state, text(args.collectionId, "collectionId"));
        const mine = created.has("collection", col, col);
        const title = col.title, before = structuredClone({ title, description: col.description, headers: col.headers, vars: col.vars, authConfig: col.authConfig });
        const replaced = applySettings(col, args);
        if (args.title !== undefined && text(args.title, "title") !== col.title) { replaced.unshift("title"); col.title = args.title.trim(); }
        if (args.description !== undefined && String(args.description) !== (col.description || "")) {
          if (col.description) replaced.push("description");
          col.description = String(args.description);
        }
        if (replaced.length && !mine)
          question = { kind: "collection", title: tr`${short(title)} 컬렉션 설정을 바꿀까요?`, lines: [tr`바뀌는 항목: ${replaced.join(", ")}`],
            detail: changeText(before, col, replaced) };
      }
      await save(state, question);
      target(col.title);
      return collectionView(state, col);
    },

    async set_folder(args) {
      assertSaved();
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      let path = folderPath(args.path, "path");
      col.folders ||= [];
      const known = (value) => col.folders.some((folder) => inside(folder.path, value)) ||
        (col.requests || []).some((request) => inside(request.group, value));
      let folder = col.folders.find((item) => item.path === path);
      if (args.newPath !== undefined) {
        const next = folderPath(args.newPath, "newPath");
        if (!known(path)) throw Error(`Folder not found: ${path}`);
        if (next !== path) {
          if (inside(next, path)) throw Error("A folder cannot move into itself.");
          if (known(next)) throw Error(`A folder already exists at ${next}. Move the requests one by one with set_request and group.`);
          for (const item of col.folders) {
            if (!inside(item.path, path)) continue;
            const mine = created.has("folder", col, item);
            item.path = next + item.path.slice(path.length);
            if (mine) created.add("folder", col, item);
          }
          for (const request of col.requests || []) if (inside(request.group, path)) request.group = next + request.group.slice(path.length);
          path = next;
          folder = col.folders.find((item) => item.path === path);
        }
      }
      if (!folder) {
        folder = { path, vars: [], headers: [], authConfig: { type: "inherit" } };
        col.folders.push(folder);
        created.add("folder", col, folder);
      }
      const before = structuredClone(folder), mine = created.has("folder", col, folder);
      const replaced = applySettings(folder, args);
      await save(state, replaced.length && !mine ? {
        kind: "collection", title: tr`${short(path)} 폴더 설정을 바꿀까요?`,
        lines: [tr`컬렉션: ${short(col.title)}`, tr`바뀌는 항목: ${replaced.join(", ")}`], detail: changeText(before, folder, replaced),
      } : null);
      return collectionView(state, col).folders.find((item) => item.path === path);
    },

    async list_environments(args) {
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      return (col.environments || []).map((environment) => environmentView(state, col, environment));
    },

    async set_environment(args) {
      assertSaved();
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      let environment, mine = true, renamed = "";
      if (args.environmentId === undefined) {
        environment = { id: randomUUID(), name: text(args.name, "name"), values: {} };
        col.environments = [...(col.environments || []), environment];
        created.add("environment", col, environment);
      } else {
        environment = environmentById(col, text(args.environmentId, "environmentId"));
        mine = created.has("environment", col, environment);
        // Two environments that trade names send the person's requests to the other server.
        const name = args.name === undefined ? environment.name : text(args.name, "name");
        if (name !== environment.name) renamed = environment.name || environment.id;
        environment.name = name;
      }
      if (args.variables !== undefined && !Array.isArray(args.variables))
        throw Error('variables must be an array such as [{"name":"baseUrl","value":"http://localhost:3000"}].');
      environment.values ||= {};
      const off = new Set(environment.disabled || []);
      const replaced = [];
      for (const variable of args.variables || []) {
        const name = text(variable?.name, "variables[].name");
        if (/[{}]/.test(name) || ["__proto__", "constructor", "prototype"].includes(name)) throw Error(`Invalid variable name: ${name}`);
        if (variable.value !== undefined) {
          if (environment.file) throw Error(`${environment.name} is linked to a .env file. Change the file, then reload it in the app. Only enabled can be changed here.`);
          const value = String(variable.value);
          if (value.includes(REDACTED)) throw Error(`The value of ${name} contains ${REDACTED}. Leave out value to keep the saved one.`);
          const old = environment.values[name];
          if (String(old ?? "") !== "" && old !== value) replaced.push({ name, old, value });
          environment.values[name] = value;
        } else if (!Object.hasOwn(environment.values, name))
          throw Error(`Variable not found: ${name}. Pass a value to create it.`);
        if (variable.enabled !== undefined) variable.enabled === false ? off.add(name) : off.delete(name);
      }
      setOff(environment, [...off]);
      if (args.select === true) state.selectedEnvironments = { ...state.selectedEnvironments, [col.id]: environment.id };
      await save(state, (replaced.length || renamed) && !mine ? {
        kind: "environment",
        title: replaced.length ? tr`${short(renamed || environment.name)} 환경의 값을 바꿀까요?` : tr`${short(renamed)} 환경의 이름을 바꿀까요?`,
        lines: [tr`컬렉션: ${short(col.title)}`, ...(renamed ? [tr`이름: ${short(renamed)} → ${short(environment.name)}`] : []),
          ...(replaced.length ? [tr`바뀌는 변수: ${replaced.map(({ name }) => short(name)).join(", ")}`] : [])],
        detail: replaced.map(({ name, old, value }) => `${short(name)}\n- ${hiddenValue(name, old) ? "••••••" : short(old, 200)}\n+ ${short(mask(value), 1000)}`).join("\n\n"),
        shows: replaced.map(({ name }) => name),
      } : null);
      await syncMock(state, col);
      return environmentView(state, col, environment);
    },

    async import_curl(args) {
      assertSaved();
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const imported = parseCurl(text(args.curl, "curl"));
      const next = { ...newRequest(args.group === undefined ? "" : folderPath(args.group, "group")), ...imported };
      next.name = args.name === undefined ? `${imported.method} ${new URL(imported.url).pathname}` : text(args.name, "name");
      col.requests = [...(col.requests || []), next];
      created.add("request", col, next);
      await save(state);
      const typed = directSecrets({ requests: [next] }).length;
      return {
        ...redactSettings(next),
        ...(typed ? { warning: `${typed} secret value(s) were typed into the command and are now saved in this request. Suggest moving them into an environment variable.` } : {}),
      };
    },

    async delete_item(args) {
      assertSaved();
      const state = await workspace();
      const col = collectionById(state, text(args.collectionId, "collectionId"));
      const type = args.type;
      if (!DELETE_TYPES.includes(type)) throw Error(`type must be one of ${DELETE_TYPES.join(", ")}.`);
      if (type === "collection") {
        const question = { kind: "delete", title: tr`${short(col.title)} 컬렉션을 지울까요?`,
          lines: [tr`요청 ${(col.requests || []).length}개와 환경 ${(col.environments || []).length}개도 함께 지워요.`] };
        state.collections = state.collections.filter((item) => item.id !== col.id);
        state.tabs = (state.tabs || []).filter((tab) => tab.cid !== col.id);
        delete state.selectedEnvironments?.[col.id];
        if (state.activeCollection === col.id) state.activeCollection = state.collections[0]?.id || null;
        await save(state, question);
        return { deleted: true, type, id: col.id };
      }
      let question;
      const target = text(args.id, "id");
      if (type === "request") {
        const request = requestById(col, target);
        const courses = (col.rides || []).filter((ride) => (ride.steps || []).some((step) => (step.requestId ?? step) === target));
        question = { kind: "delete", title: tr`${short(request.name || request.url)} 요청을 지울까요?`,
          lines: [tr`컬렉션: ${short(col.title)}`, ...(courses.length ? [tr`이 요청을 쓰는 코스에서도 빠져요: ${courses.map((ride) => short(ride.name)).join(", ")}`] : [])] };
        col.requests = col.requests.filter((item) => item.id !== target);
        for (const ride of courses) ride.steps = ride.steps.filter((step) => (step.requestId ?? step) !== target);
      } else if (type === "folder") {
        const path = folderPath(target, "id");
        col.folders ||= [];
        const { requests, folders } = folderContents(col, path);
        if (!col.folders.some((folder) => folder.path === path) && !requests.length && !folders.length) throw Error(`Folder not found: ${path}`);
        question = { kind: "delete", title: tr`${short(path)} 폴더를 지울까요?`,
          lines: [tr`안에 있는 요청 ${requests.length}개는 한 단계 위로 옮겨요. 폴더에 설정한 변수, 헤더, 인증은 사라져요.`] };
        removeFolder(col, path);
      } else if (type === "environment") {
        const environment = environmentById(col, target);
        if (col.environments.length === 1) throw Error("A collection needs at least one environment.");
        question = { kind: "delete", title: tr`${short(environment.name)} 환경을 지울까요?`,
          lines: [tr`컬렉션: ${short(col.title)}`, tr`변수 ${Object.keys(environment.values || {}).length}개와 그 값도 함께 지워요.`] };
        col.environments = col.environments.filter((item) => item !== environment);
      } else {
        const environment = environmentById(col, text(args.environmentId, "environmentId"));
        if (environment.file) throw Error(`${environment.name} is linked to a .env file. Remove the variable from the file.`);
        if (!Object.hasOwn(environment.values || {}, target)) throw Error(`Variable not found: ${target}`);
        question = { kind: "delete", title: tr`${short(target)} 변수를 지울까요?`, lines: [tr`${short(environment.name)} 환경에 저장한 값도 함께 지워요.`] };
        delete environment.values[target];
        setOff(environment, (environment.disabled || []).filter((name) => name !== target));
      }
      await save(state, question);
      await syncMock(state, col);
      return { deleted: true, type, id: target };
    },

    async export_collection(args) {
      const state = await workspace();
      return exported(collectionById(state, text(args.collectionId, "collectionId")));
    },
  };
  return { has: (name) => Object.hasOwn(tools, name), call: (name, args) => tools[name](args) };
}

// The app leaves URLs, bodies and scripts alone when exporting, because a person
// reviews the file. An agent gets those hidden as well.
function exported(col) {
  const shared = shareCollection(col);
  shared.requests = (shared.requests || []).map((request) => redactSettings(request));
  if (shared.interceptors)
    for (const name of ["before", "after"]) shared.interceptors[name] = redactScript(shared.interceptors[name]);
  for (const rule of shared.mock?.rules || []) {
    if (rule.body) rule.body = redactBody(rule.body);
    if (rule.headers) rule.headers = redactHeaders(rule.headers);
    if (rule.when) rule.when = { ...redactBody(rule.when), ...(rule.when.headers ? { headers: redactHeaders(rule.when.headers) } : {}) };
  }
  if (shared.source) shared.source = redactUrl(shared.source);
  delete shared.syncUndo; // An older copy of the requests, not part of a share.
  return {
    fileName: "collection.json",
    emptiedSecrets: directSecrets(col).length,
    note: "Environment values are not included. Save the collection field as the file.",
    collection: shared,
  };
}

module.exports = { AUTH_HINT, authPatch, workspaceToolDefinitions, createWorkspaceTools, exported };
