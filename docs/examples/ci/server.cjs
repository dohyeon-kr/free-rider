"use strict";

// A small API to try the example with: node docs/examples/ci/server.cjs [port]
// The passwords here are made up and protect nothing.
const http = require("node:http");

const USER = { password: "example-password" }, CLIENT = "Basic " + Buffer.from("ci:example-client-secret").toString("base64");
const orders = [];

http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const reply = (status, value, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(value));
  };
  const loggedIn = req.headers.authorization === "Bearer example-session-token";
  switch (`${req.method} ${req.url}`) {
    case "POST /login":
      return JSON.parse(body || "{}").password === USER.password ? reply(200, { accessToken: "example-session-token" }) : reply(401, { error: "wrong password" });
    case "POST /orders":
      if (!loggedIn) return reply(401, { error: "log in first" });
      orders.push(JSON.parse(body));
      return reply(201, { id: orders.length });
    case "GET /orders":
      return loggedIn ? reply(200, orders) : reply(401, { error: "log in first" });
    case "POST /oauth/token":
      return req.headers.authorization === CLIENT ? reply(200, { access_token: "example-access-token", token_type: "Bearer", expires_in: 600 }) : reply(401, { error: "invalid_client" });
    case "GET /report":
      return req.headers.authorization === "Bearer example-access-token" ? reply(200, { orders: orders.length }) : reply(403, { error: "no access" });
    case "GET /unstable":
      return reply(500, { error: "the database did not answer" });
    default:
      return reply(404, { error: "not found" });
  }
}).listen(Number(process.argv[2] || 4600), "127.0.0.1", function () { console.log(`http://127.0.0.1:${this.address().port}`); });
