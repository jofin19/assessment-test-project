const express = require('express');
const crypto = require('crypto');
const client = require('prom-client');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const APP_ENV = process.env.NODE_ENV || 'production';

// Structured JSON logger for CloudWatch Logs Insights
function log(level, msg, meta = {}) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      service: 'payments-api',
      env: APP_ENV,
      msg,
      ...meta,
    })
  );
}

// Prometheus metrics registry
const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests processed',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

app.use(express.json());

// Request tracing, metrics, and structured access logging
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('x-request-id', requestId);

  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.route ? req.route.path : req.path;

    if (route !== '/metrics' && route !== '/healthz') {
      httpRequestsTotal.inc({ method: req.method, route, status_code: res.statusCode });
      httpRequestDuration.observe(
        { method: req.method, route, status_code: res.statusCode },
        durationSec
      );
      log(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
        requestId,
        method: req.method,
        route,
        statusCode: res.statusCode,
        durationMs: Math.round(durationSec * 1000),
      });
    }
  });

  next();
});

// Liveness probe: verifies event loop is responsive
app.get('/healthz', (_req, res) => {
  res.status(200).json({ status: 'alive' });
});

// Readiness probe: verifies required runtime secrets are mounted
app.get('/readyz', (_req, res) => {
  if (!process.env.API_SIGNING_KEY) {
    log('error', 'readiness_failed_missing_secret');
    return res.status(503).json({ status: 'not_ready', reason: 'missing_configuration' });
  }
  return res.status(200).json({ status: 'ready' });
});

// Prometheus scrape endpoint
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// Sample business endpoint
app.get('/api/v1/status', (_req, res) => {
  res.status(200).json({
    service: 'payments-api',
    environment: APP_ENV,
    version: process.env.APP_VERSION || '1.0.0',
  });
});

let server;
if (require.main === module) {
  server = app.listen(PORT, '0.0.0.0', () => {
    log('info', 'server_started', { port: PORT });
  });

  // Graceful shutdown on Kubernetes SIGTERM
  process.on('SIGTERM', () => {
    log('info', 'sigterm_received_draining_connections');
    server.close(() => {
      log('info', 'server_closed');
      process.exit(0);
    });
  });
}

module.exports = app;
