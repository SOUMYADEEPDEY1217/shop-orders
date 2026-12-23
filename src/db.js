"use strict";

const fs = require("node:fs");
const { Pool } = require("pg");

function buildSslConfig(dbConfig, readFile = fs.readFileSync) {
  if (!dbConfig.sslEnabled) {
    return false;
  }

  if (!dbConfig.sslCaPath) {
    throw new Error("DB_SSL_CA_PATH must be set when database SSL is enabled.");
  }

  const ca = readFile(dbConfig.sslCaPath, "utf8");
  return {
    rejectUnauthorized: true,
    ca,
  };
}

function createPool(dbConfig, options = {}) {
  const readFile = options.readFile || fs.readFileSync;
  const ssl = buildSslConfig(dbConfig, readFile);

  const poolConfig = dbConfig.connectionString
    ? { connectionString: dbConfig.connectionString, ssl }
    : {
        host: dbConfig.host,
        port: dbConfig.port,
        database: dbConfig.database,
        user: dbConfig.user,
        password: dbConfig.password,
        ssl,
      };

  return new Pool({
    ...poolConfig,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

module.exports = { buildSslConfig, createPool };
