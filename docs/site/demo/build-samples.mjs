/**
 * Writes samples.json, the sample data behind the OpenAPI and Git screens on the
 * landing page. Everything in it comes out of the app's own modules: the parser
 * reads the two specs, and the Git module saves, diffs and commits a real
 * collection file in a temporary repository.
 *
 *   npm install            (repository root, for the app's YAML parser)
 *   node docs/site/demo/build-samples.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shareCollection } from '../../../src/modules/workspace/share.mjs';
import { createWorkspace } from './client.mjs';

const require = createRequire(import.meta.url);
const { parseSpec, operations } = require('../../../src/modules/sync/index.cjs');
const { GitWorkspace } = require('../../../src/modules/git/index.cjs');
const here = dirname(fileURLToPath(import.meta.url));

const response = `responses: { '200': { description: OK, content: { application/json: { schema: { type: object } } } } }`;
const spec = ({ status, filter, refund, sessions }) => `openapi: 3.1.0
info: { title: Store API, version: ${refund ? '2.1.0' : '2.0.0'} }
servers: [{ url: https://api.freerider.example }]
paths:
  /orders:
    get:
      tags: [Orders]
      summary: List orders
      parameters:
        - { name: limit, in: query, schema: { type: integer, default: 2 }, example: 2 }
${status ? '        - { name: status, in: query, required: true, schema: { type: string } }\n' : ''}      ${response}
  /products:
    get:
      tags: [Catalog]
      summary: List products
      parameters:
        - { name: ${filter}, in: query, schema: { type: string }, example: desk }
      ${response}
${refund ? `  /orders/{id}/refund:
    post:
      tags: [Orders]
      summary: Refund an order
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      ${response}
` : ''}${sessions ? `  /sessions:
    delete:
      tags: [Authentication]
      summary: End all sessions
      ${response}
` : ''}`;

const synced = operations(parseSpec(spec({ status: false, filter: 'tag', refund: false, sessions: true })))
  .map(request => ({ ...request, baseline: structuredClone(request) }));
const generated = operations(parseSpec(spec({ status: true, filter: 'category', refund: true, sessions: false })));
// The user repeated a filter that the new spec renames, so the two collide.
const products = synced.find(request => request.id === 'GET /products');
products.query = ['desk', 'audio'].map(value => ({ key: 'tag', value, enabled: true }));

const collection = createWorkspace().collections[0];
const folder = await mkdtemp(join(tmpdir(), 'free-rider-samples-'));
let git;
try {
  const root = join(folder, 'store-api');
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', root]);
  for (const [name, value] of [['user.name', 'Sample'], ['user.email', 'sample@example.test'], ['commit.gpgsign', 'false']]) {
    execFileSync('git', ['-C', root, 'config', name, value]);
  }
  const workspace = new GitWorkspace();
  await workspace.open(root);
  const commit = async message => {
    await workspace.diff();
    return workspace.commit(message);
  };
  const request = id => collection.requests.find(item => item.id === id);
  await workspace.save(shareCollection({ ...collection, requests: [request('login')] }));
  await commit('Add login request');
  await workspace.save(shareCollection(collection));
  await commit('Add profile and order requests');
  request('orders').url = '{{baseUrl}}/v2/orders';
  request('orders').query[0].value = '10';
  const info = await workspace.save(shareCollection(collection));
  const diff = await workspace.diff();
  const committed = await workspace.commit('Move order list to v2');
  const shown = value => ({ ...value, root: '~/work/store-api' });
  git = { info: shown(info), diff, committed: shown(committed) };
} finally {
  await rm(folder, { recursive: true, force: true });
}

const samples = {
  openapi: { source: 'https://api.freerider.example/openapi.yaml', title: 'Store API', baseUrl: 'https://api.freerider.example', requests: synced, generated },
  git,
};
await writeFile(join(here, 'samples.json'), JSON.stringify(samples, null, 1) + '\n');
console.log(`samples.json: ${synced.length} saved and ${generated.length} incoming operations, ${diff(git.diff)} changed lines`);
function diff(text) { return text.split('\n').filter(line => /^[+-](?![+-])/.test(line)).length; }
