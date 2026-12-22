const BASE_URL = (process.env.BASE_URL || "http://localhost:5000").replace(/\/+$/, "");

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, message });
    console.error(`FAIL: ${name} -> ${message}`);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function run() {
  console.log(`Running VoltOps API smoke test against ${BASE_URL}\n`);

  await check("GET / returns 200", async () => {
    const res = await fetch(`${BASE_URL}/`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.status === "running", `Expected status "running", got ${body.status}`);
  });

  await check("GET /api/health returns 200 with status ok", async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.status === "ok", `Expected status "ok", got ${body.status}`);
    assert(typeof body.uptime === "number", "Expected numeric uptime");
    assert(typeof body.timestamp === "string", "Expected timestamp string");
  });

  await check("GET /api/docs.json returns 200 with openapi 3.0.3", async () => {
    const res = await fetch(`${BASE_URL}/api/docs.json`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.openapi === "3.0.3", `Expected openapi "3.0.3", got ${body.openapi}`);
  });

  let token = "";
  await check("POST /api/auth/login returns JWT for seeded customer", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "customer@voltops.test",
        password: "password123",
      }),
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(typeof body.token === "string" && body.token.length > 0, "Expected non-empty JWT token");
    token = body.token;
  });

  await check("GET /api/customers/subscription returns 200 with token", async () => {
    assert(token.length > 0, "Skipped: no auth token from login");
    const res = await fetch(`${BASE_URL}/api/customers/subscription`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
  });

  await check("GET /api/requests returns 200 with token", async () => {
    assert(token.length > 0, "Skipped: no auth token from login");
    const res = await fetch(`${BASE_URL}/api/requests`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
  });

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\nSummary: ${passedCount}/${results.length} checks passed, ${failedCount} failed.`);

  process.exit(failedCount === 0 ? 0 : 1);
}

run();
