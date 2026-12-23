/**
 * The sample messages the landing draws with. The hero's field, and every section's
 * heading figure, are made of these letters. They match what the demo sends and answers
 * (demo/client.mjs), its spec review and its Git diff (demo/samples.json); a test compares them.
 */
export const MESSAGES = Object.freeze({
  login: {
    request: ['POST /auth/login HTTP/1.1', 'host: api.freerider.example', 'content-type: application/json', '', '{', '  "email": "rider@example.test",', '  "password": "demo-only"', '}'],
    response: ['HTTP/1.1 200', 'content-type: application/json', '', '{', '  "token": "demo-token-not-a-real-credential",', '  "user": { "id": "user_demo", "name": "Rider" }', '}'],
  },
  profile: {
    request: ['GET /users/me HTTP/1.1', 'host: api.freerider.example', 'authorization: Bearer {{authToken}}', 'accept: application/json'],
    response: ['HTTP/1.1 200', 'content-type: application/json', '', '{', '  "id": "user_demo", "name": "Rider",', '  "email": "rider@example.test", "plan": "free"', '}'],
  },
  orders: {
    request: ['GET /orders?limit=2 HTTP/1.1', 'host: api.freerider.example', 'authorization: Bearer {{authToken}}', 'accept: application/json'],
    response: ['HTTP/1.1 200', 'content-type: application/json', '', '{ "data": [', '  { "id": "FR-1042", "total": 129, "status": "paid" },', '  { "id": "FR-1043", "total": 89, "status": "shipped" }', '] }'],
  },
})

/**
 * One text that the sections pass on. Each section's heading figure starts as the
 * previous section's text and rearranges the same characters into its own.
 */
export const RELAY = Object.freeze({
  response: ['HTTP/1.1 200', '{ "data": [', '  { "id": "FR-1042", "total": 129,', '    "status": "paid" },', '  { "id": "FR-1043", "total": 89,', '    "status": "shipped" }', '] }'],
  openapi: ['  /orders:', '    get:', '      parameters:', '        - name: limit', '          in: query', '+       - name: status', '+         in: query', '+         required: true'],
  git: ['  "name": "Orders",', '  "method": "GET",', '- "url": "{{baseUrl}}/orders",', '+ "url": "{{baseUrl}}/v2/orders",', '  "key": "limit",', '- "value": "2",', '+ "value": "10",'],
  ride: ['Smoke test', '', '1  POST  Login     PASS  200', '2  GET   Profile   PASS  200', '3  GET   Orders    PASS  200', '', 'PASSED · 3/3 steps'],
  mcp: ['{ "method": "tools/call",', '  "params": {', '    "name": "ride_course",', '    "arguments": {', '      "collectionId": "demo-store",', '      "courseId": "smoke"', '} } }'],
})
