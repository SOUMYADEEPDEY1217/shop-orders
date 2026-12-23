"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadConfig } = require("./config");
const { createPool } = require("./db");

async function runMigrations(db) {
  const migrationPath = path.join(__dirname, "migrations", "001_init.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");
  await db.query(sql);
}

async function main() {
  const config = loadConfig();
  const pool = createPool(config.db);

  try {
    await runMigrations(pool);
    console.log("Database migration completed.");
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Migration failed:", err.message);
    process.exitCode = 1;
  });
}

module.exports = { runMigrations };
