const test = require("node:test");
const assert = require("node:assert/strict");
const { createCookieJar } = require("../src/modules/cli/cookies.cjs");

function jar(now = () => 0) {
  const sent = [];
  let lines = [];
  const cookies = createCookieJar({ now, userAgent: "FreeRider/1", fetcher: async (url, { headers }) => {
    sent.push(headers);
    return new Response("", { headers: lines.map((line) => ["set-cookie", line]) });
  } });
  return {
    sent, set: async (url, ...values) => { lines = values; await cookies.send(url); lines = []; },
    at: (url) => cookies.get(url).map(({ name, value }) => `${name}=${value}`).join("; "), send: cookies.send,
  };
}

test("cookies go back to the host and path they came from", async () => {
  const { set, at } = jar();
  await set("https://api.test/v1/login", "a=1", "b=2; Path=/", "c=3; Path=/v1/users");
  assert.equal(at("https://api.test/v1/x"), "a=1; b=2");
  assert.equal(at("https://api.test/v1/users/7"), "c=3; a=1; b=2");
  assert.equal(at("https://api.test/v10"), "b=2");
  assert.equal(at("https://sub.api.test/v1/x"), "");
  assert.equal(at("https://other.test/v1/x"), "");
});

test("a cookie for a parent domain reaches its hosts and nobody else", async () => {
  const { set, at } = jar();
  await set("https://login.shop.test/", "a=1; Domain=.shop.test", "b=2; Domain=other.test", "c=3; Domain=test", "d=4; Domain=evil-shop.test");
  assert.equal(at("https://api.shop.test/"), "a=1");
  assert.equal(at("https://notshop.test/"), "");
  assert.equal(at("https://other.test/"), "");
});

test("secure cookies stay on https and on this computer", async () => {
  const { set, at } = jar();
  await set("https://api.test/", "a=1; Secure");
  await set("http://api.test/", "b=2; Secure", "c=3");
  await set("http://127.0.0.1:3000/", "d=4; Secure");
  assert.equal(at("http://api.test/"), "c=3");
  assert.equal(at("https://api.test/"), "a=1; c=3");
  assert.equal(at("http://127.0.0.1:4000/"), "d=4");
});

test("cookies are replaced, end in time and can be deleted", async () => {
  let now = 0;
  const { set, at } = jar(() => now);
  await set("https://api.test/", "a=1", "b=1; Max-Age=10", "c=1; Expires=Thu, 01 Jan 1970 00:00:20 GMT", "d=1");
  await set("https://api.test/", "a=2", "d=; Max-Age=0");
  assert.equal(at("https://api.test/"), "a=2; b=1; c=1");
  now = 10000;
  assert.equal(at("https://api.test/"), "a=2; c=1");
  now = 20000;
  assert.equal(at("https://api.test/"), "a=2");
});

test("cookies that a browser refuses are refused", async () => {
  const { set, at } = jar();
  await set("https://api.test/", "a=1; SameSite=None", "__Host-b=1; Path=/", "__Secure-c=1", "__Host-d=1; Secure; Path=/x", "__Host-e=1; Secure; Path=/; Domain=api.test", "=", "");
  assert.equal(at("https://api.test/x"), "");
  await set("https://api.test/", "a=1; SameSite=None; Secure", "__Host-b=1; Secure; Path=/");
  assert.equal(at("https://api.test/"), "a=1; __Host-b=1");
});

test("a redirect is an error, and its cookies are kept", async () => {
  const cookies = createCookieJar({ fetcher: async () => new Response("", { status: 302, headers: [["location", "/home"], ["set-cookie", "a=1; Path=/"]] }) });
  await assert.rejects(cookies.send("https://api.test/login", { redirect: "error" }), /redirect/);
  assert.equal(cookies.get("https://api.test/")[0].value, "1");
});

test("a stored cookie takes the place of a typed Cookie header, as in the app", async () => {
  const { set, send, sent } = jar();
  await send("https://api.test/", { headers: { cookie: "typed=1" } });
  assert.equal(sent.at(-1).cookie, "typed=1");
  await set("https://api.test/", "a=1");
  await send("https://api.test/", { headers: { cookie: "typed=1", "user-agent": "mine" } });
  assert.deepEqual(sent.at(-1), { Cookie: "a=1", "user-agent": "mine" });
});
