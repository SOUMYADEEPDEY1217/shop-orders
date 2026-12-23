"use strict";

const path = require("node:path");
const express = require("express");
const { validateOrderInput } = require("./validation");

function mapOrderRow(row) {
  return {
    id: Number(row.id),
    customerName: row.customer_name,
    itemName: row.item_name,
    quantity: Number(row.quantity),
    status: row.status,
    createdAt: row.created_at,
    processedAt: row.processed_at || null,
  };
}

function createWebApp({ db, sqs, logger = console }) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use(express.static(path.join(__dirname, "..", "public")));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", role: "web" });
  });

  app.get("/api/orders", async (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 500 ? rawLimit : 100;

    try {
      const result = await db.query(
        `SELECT id, customer_name, item_name, quantity, status, created_at, processed_at
         FROM orders
         ORDER BY id DESC
         LIMIT $1`,
        [limit]
      );

      res.status(200).json({ orders: result.rows.map(mapOrderRow) });
    } catch (err) {
      logger.error("Failed to list orders:", err.message);
      res.status(500).json({ error: "Unable to load orders right now." });
    }
  });

  app.post("/api/orders", async (req, res) => {
    const validation = validateOrderInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: "Please fix the highlighted fields.",
        errors: validation.errors,
      });
    }

    const { customerName, itemName, quantity } = validation.value;
    let savedOrder;

    try {
      const result = await db.query(
        `INSERT INTO orders (customer_name, item_name, quantity, status)
         VALUES ($1, $2, $3, $4)
         RETURNING id, customer_name, item_name, quantity, status, created_at, processed_at`,
        [customerName, itemName, quantity, "pending"]
      );
      savedOrder = mapOrderRow(result.rows[0]);
    } catch (err) {
      logger.error("Failed to save order:", err.message);
      return res.status(500).json({ error: "Unable to save your order right now." });
    }

    let queued = false;
    let messageId = null;

    try {
      const sendResult = await sqs.sendOrderId(savedOrder.id);
      queued = true;
      messageId = sendResult?.messageId || null;
    } catch (err) {
      logger.error(`Failed to enqueue order ${savedOrder.id}:`, err.message);
    }

    if (!queued) {
      return res.status(202).json({
        order: savedOrder,
        queued: false,
        warning:
          "Order saved as pending, but queueing for background processing failed. Retry later.",
      });
    }

    return res.status(201).json({
      order: savedOrder,
      queued: true,
      messageId,
    });
  });

  // Catch malformed JSON or unexpected middleware errors without crashing
  app.use((err, _req, res, _next) => {
    if (err && err.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Request body must be valid JSON." });
    }
    logger.error("Unhandled web error:", err?.message || err);
    return res.status(500).json({ error: "Internal server error." });
  });

  return app;
}

module.exports = { createWebApp };
