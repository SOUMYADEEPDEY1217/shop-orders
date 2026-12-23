"use strict";

const { loadConfig } = require("./config");
const { createPool } = require("./db");
const { runMigrations } = require("./migrate");
const { createSqsSender } = require("./sqs");
const { createWebApp } = require("./web-app");
const { createWorkerApp } = require("./worker-app");

async function startServer() {
  const config = loadConfig();
  const db = createPool(config.db);

  if (config.role === "web" && process.env.RUN_MIGRATIONS !== "false") {
    try {
      await runMigrations(db);
      console.log("Database migrations verified.");
    } catch (err) {
      console.error("Database migration failed on startup:", err.message);
      // Do not crash the process; /health remains available so EB surfaces logs cleanly.
    }
  }

  const app =
    config.role === "worker"
      ? createWorkerApp({ db })
      : createWebApp({
          db,
          sqs: createSqsSender({
            region: config.awsRegion,
            queueUrl: config.sqsQueueUrl,
          }),
        });

  const server = app.listen(config.port, () => {
    console.log(`Shop order ${config.role} server listening on port ${config.port}`);
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(() => {
      db.end()
        .catch((err) => console.error("Error closing DB pool:", err.message))
        .finally(() => process.exit(0));
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason);
  });

  return { server, db };
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err.message);
    process.exitCode = 1;
  });
}

module.exports = { startServer };
