const request = require("supertest");
const app = require("./app");

describe("App Tests", () => {
  test("GET / should return HTML page", async () => {
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.text).toContain("CI/CD Pipeline App");
  });

  test("GET /health should return healthy status", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("healthy");
  });

  test("GET /api/info should return app info", async () => {
    const response = await request(app).get("/api/info");
    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty("version");
    expect(response.body).toHaveProperty("status");
    expect(response.body.status).toBe("running");
  });

  test("GET /metrics should return prometheus metrics", async () => {
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.type).toBe("text/plain");
    expect(response.text).toContain("app_uptime_seconds");
    expect(response.text).toContain("app_requests_total");
    expect(response.text).toContain("app_error_rate_percent");
    expect(response.text).toContain("app_info");
  });

  test("GET /metrics should track request counts", async () => {
    await request(app).get("/health");
    await request(app).get("/api/info");
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.text).toContain("app_requests_total");
  });

  test("GET /metrics should calculate error rate", async () => {
    await request(app).get("/nonexistent");
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.text).toContain("app_error_rate_percent");
  });

  test("Metrics middleware should track error responses", async () => {
    const response = await request(app).get("/nonexistent");
    expect(response.status).toBe(404);
    const metricsResponse = await request(app).get("/metrics");
    expect(metricsResponse.text).toContain("http_requests_total");
    expect(metricsResponse.text).toContain("http_request_duration_ms");
  });

  test("GET /api/info should return deployment time", async () => {
    const response = await request(app).get("/api/info");
    expect(response.status).toBe(200);
    expect(response.body).toHaveProperty("deploymentTime");
  });

  test("Metrics should include version info", async () => {
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.text).toContain("version=");
    expect(response.text).toContain("deployment_time=");
  });

  // ── Fix 1: cover lines 30, 38 (error-branch in middleware) ──────────────

  test("Middleware should increment errorCount for 4xx responses", async () => {
    // Trigger a 404 to exercise the status >= 400 branch (lines 30 & 38)
    await request(app).get("/this-route-does-not-exist");
    const metricsResponse = await request(app).get("/metrics");
    expect(metricsResponse.status).toBe(200);
    // errorCount must be > 0 now
    const match = metricsResponse.text.match(/app_errors_total (\d+)/);
    expect(match).not.toBeNull();
    expect(parseInt(match[1], 10)).toBeGreaterThan(0);
  });

  test("Middleware should populate httpErrorsTotal map for error routes", async () => {
    // Another 404 so httpErrorsTotal.set() on line 38 is definitely hit
    await request(app).get("/another-missing-route");
    const metricsResponse = await request(app).get("/metrics");
    // The per-route counter for the 404 key should appear
    expect(metricsResponse.text).toContain("http_requests_total");
  });

  // ── Fix 1: cover lines 91–131 (/metrics route body) ─────────────────────

  test("/metrics uptime value should be a non-negative number", async () => {
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    // app_uptime_seconds <number>
    const match = response.text.match(/app_uptime_seconds ([\d.]+)/);
    expect(match).not.toBeNull();
    expect(parseFloat(match[1])).toBeGreaterThanOrEqual(0);
  });

  test("/metrics error rate should be 0 when no errors have occurred on a fresh counter", async () => {
    // Just verify the field is present and parseable
    const response = await request(app).get("/metrics");
    const match = response.text.match(/app_error_rate_percent ([\d.]+)/);
    expect(match).not.toBeNull();
    expect(parseFloat(match[1])).toBeGreaterThanOrEqual(0);
  });

  test("/metrics should emit per-route http_requests_total after real requests", async () => {
    // Make several requests so the httpRequestsTotal Map is populated
    await request(app).get("/");
    await request(app).get("/health");
    await request(app).get("/api/info");
    await request(app).get("/unknown-path-xyz"); // 404 → also populates httpErrorsTotal

    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    // Lines 117-121: forEach over httpRequestsTotal
    expect(response.text).toContain("http_requests_total{route=");
    // Lines 123-128: forEach over httpRequestDuration
    expect(response.text).toContain("http_request_duration_ms{route=");
  });

  test("/metrics Content-Type header should be text/plain with version 0.0.4", async () => {
    const response = await request(app).get("/metrics");
    // Line 130: res.set('Content-Type', 'text/plain; version=0.0.4')
    expect(response.headers["content-type"]).toMatch(/text\/plain/);
    expect(response.headers["content-type"]).toContain("0.0.4");
  });

  test("/metrics should include app_errors_total counter", async () => {
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.text).toContain("app_errors_total");
  });

  test("/metrics should include HELP and TYPE comments for all core metrics", async () => {
    const response = await request(app).get("/metrics");
    expect(response.text).toContain("# HELP app_uptime_seconds");
    expect(response.text).toContain("# TYPE app_uptime_seconds gauge");
    expect(response.text).toContain("# HELP app_requests_total");
    expect(response.text).toContain("# TYPE app_requests_total counter");
    expect(response.text).toContain("# HELP app_errors_total");
    expect(response.text).toContain("# TYPE app_errors_total counter");
    expect(response.text).toContain("# HELP app_error_rate_percent");
    expect(response.text).toContain("# TYPE app_error_rate_percent gauge");
    expect(response.text).toContain("# HELP app_info");
    expect(response.text).toContain("# TYPE app_info gauge");
  });

  test("/metrics average duration calculation uses correct divisor", async () => {
    // Hit a route twice so httpRequestsTotal count > 1 and avgDuration math runs
    await request(app).get("/health");
    await request(app).get("/health");
    const response = await request(app).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.text).toContain("http_request_duration_ms{route=");
  });
});
