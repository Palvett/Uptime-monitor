import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { makeClient, pool, startApp } from './helpers.js';

const spec = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

// Every endpoint the brief requires, as [path, method].
const required = [
  ['/health', 'get'],
  ['/monitors', 'post'],
  ['/monitors', 'get'],
  ['/monitors/{id}', 'get'],
  ['/monitors/{id}', 'patch'],
  ['/monitors/{id}', 'delete'],
  ['/monitors/{id}/checks', 'get'],
  ['/monitors/{id}/checks.csv', 'get'],
  ['/monitors/{id}/uptime', 'get'],
  ['/incidents', 'get'],
  ['/monitors/{id}/incidents', 'get'],
  ['/status', 'get'],
];

describe('OpenAPI document', () => {
  let app;
  let call;

  before(async () => {
    app = await startApp();
    call = makeClient(app.baseUrl);
  });

  after(async () => {
    await app.close();
    await pool.end();
  });

  test('documents every required endpoint', () => {
    for (const [path, method] of required) {
      assert.ok(spec.paths[path]?.[method], `${method.toUpperCase()} ${path} is not documented`);
    }
  });

  test('every operation documents at least one success response', () => {
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of ['get', 'post', 'patch', 'delete']) {
        const op = item[method];
        if (!op) continue;
        const codes = Object.keys(op.responses);
        assert.ok(
          codes.some((code) => code.startsWith('2')),
          `${method.toUpperCase()} ${path} has no 2xx response`,
        );
      }
    }
  });

  test('the spec is served as JSON at /openapi.json', async () => {
    const res = await call('GET', '/openapi.json');
    assert.equal(res.status, 200);
    assert.equal(res.body.openapi, spec.openapi);
  });

  test('Swagger UI is served at /docs', async () => {
    const res = await call('GET', '/docs/');
    assert.equal(res.status, 200);
    assert.match(res.text, /swagger/i);
  });
});