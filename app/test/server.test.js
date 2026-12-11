const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/server');

describe('payments-api endpoints', () => {
  let server;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('GET /healthz returns 200 alive', async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: 'alive' });
  });

  it('GET /readyz returns 503 when API_SIGNING_KEY is unset and 200 when set', async () => {
    delete process.env.API_SIGNING_KEY;
    const unready = await fetch(`${baseUrl}/readyz`);
    assert.equal(unready.status, 503);

    process.env.API_SIGNING_KEY = 'test-signing-key';
    const ready = await fetch(`${baseUrl}/readyz`);
    assert.equal(ready.status, 200);
    const body = await ready.json();
    assert.deepEqual(body, { status: 'ready' });
  });

  it('GET /api/v1/status returns service metadata', async () => {
    const res = await fetch(`${baseUrl}/api/v1/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.service, 'payments-api');
  });

  it('GET /metrics exposes Prometheus metrics', async () => {
    const res = await fetch(`${baseUrl}/metrics`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /http_requests_total/);
  });
});
