"use strict";

// Hints for the client: what only reads, what can lose something, what reaches
// a server outside the app. Clients use them to decide when to ask first.
const READ = { readOnlyHint: true, openWorldHint: false };
const READ_REMOTE = { readOnlyHint: true, openWorldHint: true };
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const EDIT = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const LOSE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const SEND = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
const SWITCH = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const TOOLS = {
  list_collections: ["List collections", READ],
  get_collection: ["Read collection settings", READ],
  set_collection: ["Create or change a collection", EDIT],
  set_folder: ["Create, change or move a folder", EDIT],
  list_environments: ["List environments and variable names", READ],
  set_environment: ["Create or change an environment", EDIT],
  list_requests: ["List requests", READ],
  get_request: ["Read a request", READ],
  set_request: ["Create or change a request", EDIT],
  import_curl: ["Create a request from cURL", ADD],
  send_request: ["Send a request", SEND],
  send_concurrent: ["Send a request many times at once", SEND],
  get_concurrent_result: ["Read the result of concurrent requests", READ],
  stop_concurrent: ["Stop concurrent requests", SWITCH],
  get_last_response: ["Read the latest response", READ],
  check_responses: ["Check responses against the spec", READ],
  get_collection_interceptors: ["Read scripts", READ],
  set_collection_interceptors: ["Change scripts", EDIT],
  list_courses: ["List Courses", READ],
  get_course: ["Read a Course", READ],
  set_course: ["Create or change a Course", EDIT],
  delete_course: ["Delete a Course", LOSE],
  ride_course: ["Run a Course", SEND],
  get_openapi_spec: ["Read the linked OpenAPI spec", READ_REMOTE],
  set_openapi_source: ["Link an OpenAPI spec", { ...EDIT, openWorldHint: true }],
  unlink_openapi: ["Unlink the OpenAPI spec", LOSE],
  review_openapi: ["Review OpenAPI changes", READ_REMOTE],
  apply_openapi_review: ["Apply OpenAPI changes", LOSE],
  get_mock_server: ["Read Mock server status", READ],
  list_mock_rules: ["List Mock rules", READ],
  start_mock_server: ["Start the Mock server", SWITCH],
  stop_mock_server: ["Stop the Mock server", SWITCH],
  select_mock_scenario: ["Select a Mock scenario", SWITCH],
  set_mock_scenario: ["Create or rename a Mock scenario", ADD],
  delete_mock_scenario: ["Delete a Mock scenario", LOSE],
  set_mock_rule: ["Create or replace a Mock rule", EDIT],
  delete_mock_rule: ["Delete a Mock rule", LOSE],
  create_mock_from_history: ["Create a Mock rule from a response", EDIT],
  list_network_history: ["List recent requests", READ],
  get_network_entry: ["Read a recorded request", READ],
  get_git_status: ["Read Git status and diff", READ],
  commit_collection: ["Commit the collection file", LOSE],
  export_collection: ["Export a collection", READ],
  delete_item: ["Delete a request, folder, environment or collection", LOSE],
};
// Related tools stand next to each other, in the order above.
const ORDER = new Map(Object.keys(TOOLS).map((name, index) => [name, index]));

function annotate(definitions) {
  return definitions
    .map((tool) => {
      const [title, hints] = TOOLS[tool.name];
      return { name: tool.name, title, description: tool.description, inputSchema: tool.inputSchema, annotations: { title, ...hints } };
    })
    .sort((a, b) => ORDER.get(a.name) - ORDER.get(b.name));
}
const readsOnly = (name) => TOOLS[name]?.[1].readOnlyHint === true;

module.exports = { annotate, readsOnly };
