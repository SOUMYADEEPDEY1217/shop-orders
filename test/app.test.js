"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { loadConfig } = require("../src/config");
const { buildSslConfig } = require("../src/db");
const { createWebApp } = require("../src/web-app");
const { createWorkerApp } = require("../src/worker-app");
const { validateOrderInput, parseOrderIdPayload } = require("../src/validation");

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function createMockDb(initialRows = []) {
  let nextId = initialRows.length + 1;
  const rows = initialRows.map((r) => ({ ...r }));
  const calls = [];

  return {
    rows,
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      const normalized = sql.replace(/\s+/g, " ").trim().toUpperCase();

      if (normalized.startsWith("INSERT INTO ORDERS")) {
        const [customer_name, item_name, quantity, status] = params;
        const row = {
          id: nextId++,
          customer_name,
          item_name,
          quantity,
          status,
          created_at: new Date().toISOString(),
          processed_at: null,
        };
        rows.push(row);
        return { rows: [row] };
      }

      if (normalized.startsWith("SELECT ID, CUSTOMER_NAME")) {
        const limit = params[0] || 100;
        const sorted = [...rows].sort((a, b) => b.id - a.id).slice(0, limit);
        return { rows: sorted };
      }

      if (normalized.startsWith("UPDATE ORDERS SET STATUS")) {
        const [newStatus, id, requiredStatus] = params;
        const row = rows.find((r) => r.id === Number(id) && r.status === requiredStatus);
        if (!row) {
          return { rows: [] };
        }
        row.status = newStatus;
        row.processed_at = row.processed_at || new Date().toISOString();
        return { rows: [{ id: row.id, status: row.status, processed_at: row.processed_at }] };
      }

      if (normalized.startsWith("SELECT ID, STATUS FROM ORDERS")) {
        const [id] = params;
        const row = rows.find((r) => r.id === Number(id));
        return { rows: row ? [{ id: row.id, status: row.status }] : [] };
      }

      throw new Error(`Unexpected query in mock DB: ${sql}`);
    },
  };
}

describe("config & RDS SSL", () => {
  it("respects ROLE, PORT, and defaults SSL on for remote RDS hosts", () => {
    const cfg = loadConfig({
      ROLE: "worker",
      PORT: "8080",
      PGHOST: "orders.abc123.ap-south-1.rds.amazonaws.com",
    });
    assert.equal(cfg.role, "worker");
    assert.equal(cfg.port, 8080);
    assert.equal(cfg.db.sslEnabled, true);
    assert.match(cfg.db.sslCaPath, /global-bundle\.pem$/);
  });

  it("loads AWS CA bundle into pg ssl config with rejectUnauthorized: true", () => {
    const ssl = buildSslConfig(
      { sslEnabled: true, sslCaPath: "/mock/global-bundle.pem" },
      (p) => {
        assert.equal(p, "/mock/global-bundle.pem");
        return "MOCK-CA-BUNDLE";
      }
    );
    assert.deepEqual(ssl, {
      rejectUnauthorized: true,
      ca: "MOCK-CA-BUNDLE",
    });
  });

  it("disables SSL only when sslEnabled is false", () => {
    assert.equal(buildSslConfig({ sslEnabled: false }), false);
  });
});

describe("validation helpers", () => {
  it("validates valid order input and trims whitespace", () => {
    const result = validateOrderInput({
      customerName: "  Asha  ",
      itemName: "  Notebook  ",
      quantity: "3",
    });
    assert.equal(result.valid, true);
    assert.deepEqual(result.value, {
      customerName: "Asha",
      itemName: "Notebook",
      quantity: 3,
    });
  });

  it("rejects missing or invalid order fields", () => {
    const result = validateOrderInput({
      customerName: " ",
      itemName: "",
      quantity: 0,
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.customerName);
    assert.ok(result.errors.itemName);
    assert.ok(result.errors.quantity);
  });

  it("parses orderId from worker JSON object or JSON string", () => {
    assert.deepEqual(parseOrderIdPayload({ orderId: 42 }), { valid: true, orderId: 42 });
    assert.deepEqual(parseOrderIdPayload('{"orderId":7}'), { valid: true, orderId: 7 });
    assert.deepEqual(parseOrderIdPayload({ orderId: -1 }), { valid: false, orderId: null });
    assert.deepEqual(parseOrderIdPayload("not-json"), { valid: false, orderId: null });
  });
});

describe("web API", () => {
  const silentLogger = { error() {}, log() {} };

  it("creates an order as pending using parameterized SQL and sends id to SQS", async () => {
    const db = createMockDb();
    const sentIds = [];
    const sqs = {
      async sendOrderId(id) {
        sentIds.push(id);
        return { messageId: "msg-123" };
      },
    };

    const app = createWebApp({ db, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerName: "Ravi", itemName: "Pen", quantity: 5 }),
      });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.order.status, "pending");
      assert.equal(body.order.customerName, "Ravi");
      assert.equal(body.queued, true);
      assert.equal(body.messageId, "msg-123");
      assert.deepEqual(sentIds, [1]);

      // Verify parameterized SQL was used
      assert.match(db.calls[0].sql, /\$1, \$2, \$3, \$4/);
      assert.deepEqual(db.calls[0].params, ["Ravi", "Pen", 5, "pending"]);
    } finally {
      await srv.close();
    }
  });

  it("returns 400 on invalid input without touching DB or SQS", async () => {
    const db = createMockDb();
    const sqs = {
      async sendOrderId() {
        throw new Error("should not be called");
      },
    };

    const app = createWebApp({ db, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerName: "", itemName: "Pen", quantity: -2 }),
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.ok(body.errors.customerName);
      assert.ok(body.errors.quantity);
      assert.equal(db.calls.length, 0);
    } finally {
      await srv.close();
    }
  });

  it("lists orders from DB with parameterized limit", async () => {
    const db = createMockDb([
      {
        id: 1,
        customer_name: "Meera",
        item_name: "Book",
        quantity: 2,
        status: "pending",
        created_at: new Date().toISOString(),
        processed_at: null,
      },
      {
        id: 2,
        customer_name: "Kiran",
        item_name: "Lamp",
        quantity: 1,
        status: "processed",
        created_at: new Date().toISOString(),
        processed_at: new Date().toISOString(),
      },
    ]);
    const sqs = { async sendOrderId() {} };

    const app = createWebApp({ db, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/api/orders?limit=10`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.orders.length, 2);
      assert.equal(body.orders[0].id, 2);
      assert.equal(body.orders[0].status, "processed");
      assert.equal(body.orders[1].status, "pending");
      assert.match(db.calls[0].sql, /LIMIT \$1/);
      assert.deepEqual(db.calls[0].params, [10]);
    } finally {
      await srv.close();
    }
  });

  it("handles SQS failure gracefully without crashing and keeps order pending", async () => {
    const db = createMockDb();
    const sqs = {
      async sendOrderId() {
        throw new Error("SQS unavailable");
      },
    };

    const app = createWebApp({ db, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerName: "Anil", itemName: "Mug", quantity: 1 }),
      });
      const body = await res.json();

      assert.equal(res.status, 202);
      assert.equal(body.order.status, "pending");
      assert.equal(body.queued, false);
      assert.ok(body.warning);
    } finally {
      await srv.close();
    }
  });

  it("handles DB failure gracefully without crashing", async () => {
    const failingDb = {
      async query() {
        throw new Error("connection refused");
      },
    };
    const sqs = { async sendOrderId() {} };

    const app = createWebApp({ db: failingDb, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const listRes = await fetch(`${srv.url}/api/orders`);
      assert.equal(listRes.status, 500);

      const postRes = await fetch(`${srv.url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerName: "Anil", itemName: "Mug", quantity: 1 }),
      });
      assert.equal(postRes.status, 500);
    } finally {
      await srv.close();
    }
  });

  it("returns 400 on malformed JSON body", async () => {
    const db = createMockDb();
    const sqs = { async sendOrderId() {} };
    const app = createWebApp({ db, sqs, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/api/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      });
      assert.equal(res.status, 400);
    } finally {
      await srv.close();
    }
  });
});

describe("worker API (ROLE=worker)", () => {
  const silentLogger = { error() {}, log() {} };

  it("marks a pending order as processed and handles duplicate messages safely", async () => {
    const db = createMockDb([
      {
        id: 1,
        customer_name: "Priya",
        item_name: "Bag",
        quantity: 2,
        status: "pending",
        created_at: new Date().toISOString(),
        processed_at: null,
      },
    ]);

    const app = createWorkerApp({ db, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      // First delivery
      const first = await fetch(`${srv.url}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: 1 }),
      });
      const firstBody = await first.json();
      assert.equal(first.status, 200);
      assert.equal(firstBody.status, "processed");
      assert.equal(firstBody.alreadyProcessed, false);

      // Duplicate delivery
      const second = await fetch(`${srv.url}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: 1 }),
      });
      const secondBody = await second.json();
      assert.equal(second.status, 200);
      assert.equal(secondBody.status, "processed");
      assert.equal(secondBody.alreadyProcessed, true);
    } finally {
      await srv.close();
    }
  });

  it("returns 400 for invalid worker payload and 404 for unknown order", async () => {
    const db = createMockDb();
    const app = createWorkerApp({ db, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const bad = await fetch(`${srv.url}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "abc" }),
      });
      assert.equal(bad.status, 400);

      const missing = await fetch(`${srv.url}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: 999 }),
      });
      assert.equal(missing.status, 404);
    } finally {
      await srv.close();
    }
  });

  it("returns 500 on worker DB error without crashing", async () => {
    const failingDb = {
      async query() {
        throw new Error("db timeout");
      },
    };
    const app = createWorkerApp({ db: failingDb, logger: silentLogger });
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.url}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: 1 }),
      });
      assert.equal(res.status, 500);
    } finally {
      await srv.close();
    }
  });
});
