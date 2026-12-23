import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, createDemoClient } from './client.mjs';

const setup = (options = {}) => {
  const client = createDemoClient({ delay: 0, ...options });
  const workspace = createWorkspace();
  const collection = workspace.collections[0];
  const environment = collection.environments[0];
  const send = (id, changes = {}) => client.send(
    { ...structuredClone(collection.requests.find(r => r.id === id)), ...changes },
    environment, collection,
  );
  return { client, workspace, collection, environment, send };
};

test('initial workspace opens the real request renderer with three linked sample requests', () => {
  const state = createWorkspace();
  assert.equal(state.collections.length, 1);
  assert.deepEqual(state.collections[0].requests.map(r => r.id), ['login', 'profile', 'orders']);
  assert.equal(state.activeTab, 'demo-store|request|login');
  assert.equal(state.tabs.length, 3);
});

test('workspace reads and saves are cloned and reset in a new session', async () => {
  const { client } = setup();
  const first = await client['workspace-load']();
  first.collections[0].title = 'Edited';
  assert.notEqual((await client['workspace-load']()).collections[0].title, 'Edited');
  await client['workspace-save'](first);
  first.collections[0].title = 'Mutated after save';
  assert.equal((await client['workspace-load']()).collections[0].title, 'Edited');
  assert.notEqual((await createDemoClient()['workspace-load']()).collections[0].title, 'Edited');
});

test('login echoes edited JSON and captures a clearly fake token for the next request', async () => {
  const { send } = setup();
  const login = await send('login', { body: JSON.stringify({ email: 'edited@example.test', password: 'demo' }) });
  assert.equal(login.status, 200);
  assert.equal(JSON.parse(login.body).user.email, 'edited@example.test');
  assert.deepEqual(login.variables, ['authToken']);
  const profile = await send('profile');
  assert.equal(profile.status, 200);
  assert.equal(JSON.parse(profile.body).email, 'edited@example.test');
  assert.match(login.body, /demo-token/);
  assert.equal(login.headers['x-free-rider-demo'], 'true');
});

test('profile requires the demo login and rejects an edited invalid bearer token', async () => {
  const { send } = setup();
  assert.equal((await send('profile')).status, 401);
  await send('login');
  assert.equal((await send('profile', { authConfig: { type: 'bearer', token: 'wrong' } })).status, 401);
});

test('invalid JSON and missing login fields produce useful simulated errors', async () => {
  const { send } = setup();
  assert.equal((await send('login', { body: '{broken' })).status, 400);
  assert.equal((await send('login', { body: '{}' })).status, 422);
  assert.equal((await send('login', { body: 'null' })).status, 422);
});

test('query rows change the actual sample response and disabled rows are ignored', async () => {
  const { send } = setup();
  await send('login');
  const limited = await send('orders', { query: [{ key: 'limit', value: '1', enabled: true }] });
  assert.equal(JSON.parse(limited.body).data.length, 1);
  const filtered = await send('orders', { query: [{ key: 'status', value: 'shipped', enabled: true }] });
  assert.ok(JSON.parse(filtered.body).data.every(order => order.status === 'shipped'));
  const disabled = await send('orders', { query: [{ key: 'limit', value: '0', enabled: false }] });
  assert.equal(disabled.status, 200);
  const invalid = await send('orders', { query: [{ key: 'limit', value: '-1', enabled: true }] });
  assert.equal(invalid.status, 422);
});

test('absolute foreign URLs never receive simulated success or make real network calls', async () => {
  const { send } = setup();
  const oldFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('Network must never be called'); };
  try {
    assert.equal((await send('login', { url: 'https://example.com/auth/login' })).status, 403);
    assert.equal((await send('login', { url: 'file:///etc/passwd' })).status, 403);
    assert.equal((await send('login', { url: '{{baseUrl}}/unknown' })).status, 404);
    assert.equal((await send('login', { method: 'DELETE' })).status, 405);
  } finally { globalThis.fetch = oldFetch; }
});

test('cancellation stops a pending login without capturing a token or emitting a response', async () => {
  const events = [];
  const { client, send } = setup({ delay: 100, onEvent: event => events.push(event) });
  const pending = send('login');
  const rejected = assert.rejects(pending, /cancel/i);
  await client.cancel();
  await rejected;
  assert.ok(events.some(event => event.type === 'cancelled'));
  assert.ok(!events.some(event => event.type === 'response'));
  assert.equal((await send('profile')).status, 401);
});

test('desktop-only operations fail explicitly rather than pretending to save to disk', async () => {
  const { client } = setup();
  await assert.rejects(client['git-commit'](), /desktop/i);
  await assert.rejects(client['import-spec'](), /desktop/i);
  await assert.rejects(client['request-file-select'](), /desktop/i);
});

test('interceptor source and arbitrary assertions are never evaluated in the browser demo', async () => {
  const { client, collection, environment } = setup();
  const request = structuredClone(collection.requests[0]);
  request.assertions = [{ expression: 'globalThis.__demoExecuted = true' }];
  globalThis.__demoExecuted = false;
  const result = await client.send(request, environment, collection,
    { enabled: true, before: 'globalThis.__demoExecuted = true' });
  assert.equal(globalThis.__demoExecuted, false);
  assert.deepEqual(result.tests, []);
  assert.match(result.logs.join(' '), /not executed/i);
  delete globalThis.__demoExecuted;
});

test('response messages do not send bodies, credentials, or runtime tokens to the parent', async () => {
  const events = [];
  const { send } = setup({ onEvent: event => events.push(event) });
  await send('login', { body: '{"email":"private@example.test","password":"private-pass"}' });
  assert.match(JSON.stringify(events), /response/);
  assert.doesNotMatch(JSON.stringify(events), /private-pass|private@example|demo-token/);
});

test('the second environment answers a little differently', async () => {
  const { client, collection, send } = setup();
  await send('login');
  const profile = collection.requests.find(request => request.id === 'profile');
  const answers = [];
  for (const environment of collection.environments)
    answers.push(JSON.parse((await client.send(profile, environment, collection, collection.interceptors)).body));
  assert.deepEqual(answers.map(({ plan }) => plan), ['free', 'pro']);
  assert.equal(answers[0].id, answers[1].id);
});

test('a switched-off environment variable is explained instead of sent', async () => {
  const { send, environment } = setup();
  environment.disabled = ['baseUrl'];
  const result = await send('login');
  assert.equal(result.status, 400);
  assert.match(JSON.parse(result.body).message, /baseUrl is switched off in Sandbox/);
  environment.disabled = [];
  assert.equal((await send('login')).status, 200);
});

test('concurrent requests play the app\'s own events with simulated answers, and change nothing after', async () => {
  const client = createDemoClient({ delay: 0 }), events = [];
  client.onConcurrentEvent(event => events.push(event));
  const workspace = await client['workspace-load'](), [collection] = workspace.collections;
  const [login, profile] = collection.requests, environment = collection.environments[0];
  const config = { request: login, environment, collection, options: { mode: 'race', concurrency: 5, total: 5, expect: null }, rows: [] };
  const plan = await client['concurrent-plan'](config);
  assert.deepEqual([plan.total, plan.targets[0].method, plan.targets[0].path, plan.targets[0].count], [5, 'POST', '/auth/login', 5]);
  const over = async () => { while (!['done', 'stopped'].includes(events.at(-1)?.phase)) await new Promise(resolve => setTimeout(resolve, 10)); return events.at(-1); };
  const { id } = await client['concurrent-start'](plan.id);
  const done = await over();
  assert.deepEqual(done.rows.map(row => [row.state, row.status]), Array(5).fill(['done', 200]));
  assert.deepEqual([done.sent.environment, done.sent.targets[0].method, done.sent.targets[0].path], [environment.name, 'POST', '/auth/login']);
  const item = await client['concurrent-item'](id, 4);
  assert.match(item.response.body, /demo-token/);
  assert.equal(item.request.url, 'https://api.freerider.example/auth/login');
  assert.equal((await client.send(profile, environment, collection)).status, 401, 'the token of a concurrent login is not kept');

  events.length = 0;
  const slow = await client['concurrent-start']((await client['concurrent-plan']({ ...config, options: { mode: 'steady', concurrency: 2, total: 50, expect: null } })).id);
  while (!events.some(event => event.changed)) await new Promise(resolve => setTimeout(resolve, 5));
  await client['concurrent-stop'](slow.id);
  assert.ok((await over()).rows.filter(row => row.state === 'unsent').length > 40);
});
