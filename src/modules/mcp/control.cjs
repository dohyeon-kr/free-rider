"use strict";

const http = require("node:http");
const { tr } = require("../../i18n.mjs");

// Whether another Free Rider already answers on this port.
function anotherFreeRider({ host, port, path }) {
  return new Promise((resolve) => {
    const request = http.request({ host, port, path, method: "POST", timeout: 1500,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        text += chunk;
        if (text.length > 65536) request.destroy();
      });
      response.on("end", () => resolve(/"name":\s*"free-rider"/.test(text)));
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
    request.on("close", () => resolve(false));
    request.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "free-rider-check", version: "1" } } }));
  });
}
async function startProblem(error, address) {
  if (error?.code === "EADDRINUSE")
    return await anotherFreeRider(address)
      ? tr("이미 열려 있는 다른 Free Rider가 MCP를 쓰고 있어요. 그 앱을 끄고 다시 켜요.")
      : tr`${address.port}번 포트를 다른 프로그램이 쓰고 있어요. 그 프로그램을 끄고 다시 켜요.`;
  return tr`MCP를 켜지 못했어요: ${error?.message || String(error)}`;
}

// Keeps the MCP server in the state the person chose. A server that does not
// start is a message on screen, never a reason for the app not to open.
function createMcpControl({ server, preference, onChange = () => {}, onStop = () => {} }) {
  let problem = "";
  let line = Promise.resolve();
  const oneByOne = (task) => {
    const result = line.then(task);
    line = result.catch(() => {});
    return result;
  };
  function state() {
    const { enabled: running, url, port } = server.status();
    return { enabled: preference.enabled, running, url, port, problem, unreadable: preference.unreadable,
      notice: preference.enabled && !preference.noticed };
  }
  async function run() {
    problem = "";
    try {
      await server.start();
    } catch (error) {
      const { host, port, path } = server.status();
      problem = await startProblem(error, { host, port, path: path || "/mcp" });
    }
    onChange();
    return state();
  }
  return {
    state,
    // At launch: only when the person did not turn it off.
    launch: () => oneByOne(async () => preference.enabled ? run() : state()),
    toggle: (enabled) => oneByOne(async () => {
      // Remember first, so a failed start is tried again at the next launch.
      preference.enabled = enabled === true;
      if (enabled === true) return run();
      problem = "";
      onStop();
      await server.stop();
      onChange();
      return state();
    }),
    noticeSeen() {
      preference.notice();
      onChange();
      return state();
    },
  };
}

module.exports = { createMcpControl, startProblem };
