"use strict";

const express = require("express");
const { parseOrderIdPayload } = require("./validation");

function createWorkerApp({ db, logger = console }) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", role: "worker" });
  });

  app.post("/", async (req, res) => {
    const parsed = parseOrderIdPayload(req.body);
    if (!parsed.valid) {
      return res.status(400).json({ error: "A valid positive integer orderId is required." });
    }

    const { orderId } = parsed;

    try {
      // Idempotent transition: only updates pending orders once.
      const updateResult = await db.query(
        `UPDATE orders
         SET status = $1,
             processed_at = COALESCE(processed_at, NOW())
         WHERE id = $2 AND status = $3
         RETURNING id, status, processed_at`,
        ["processed", orderId, "pending"]
      );

      if (updateResult.rows.length > 0) {
        const row = updateResult.rows[0];
        return res.status(200).json({
          ok: true,
          orderId: Number(row.id),
          status: row.status,
          alreadyProcessed: false,
        });
      }

      // Check whether the order was already processed (duplicate SQS delivery) or missing.
      const checkResult = await db.query(
        `SELECT id, status
         FROM orders
         WHERE id = $1`,
        [orderId]
      );

      if (checkResult.rows.length === 0) {
        return res.status(404).json({ error: "Order not found." });
      }

      const existing = checkResult.rows[0];
      return res.status(200).json({
        ok: true,
        orderId: Number(existing.id),
        status: existing.status,
        alreadyProcessed: true,
      });
    } catch (err) {
      logger.error(`Failed to process order ${orderId}:`, err.message);
      return res.status(500).json({ error: "Failed to process order." });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Message body must be valid JSON." });
    }
    logger.error("Unhandled worker error:", err?.message || err);
    return res.status(500).json({ error: "Internal server error." });
  });

  return app;
}

module.exports = { createWorkerApp };
