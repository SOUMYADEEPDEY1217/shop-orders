"use strict";

const path = require("node:path");

function parseBoolean(value, fallback) {
  if (value === undefined || value === "") {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  return fallback;
}

function loadConfig(env = process.env) {
  const role = (env.ROLE || "web").trim().toLowerCase() === "worker" ? "worker" : "web";
  const rawPort = Number(env.PORT);
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3000;

  const dbHost = env.PGHOST || "";
  const isLocalHost = dbHost === "localhost" || dbHost === "127.0.0.1";
  const dbSslEnabled = parseBoolean(env.DB_SSL, Boolean(dbHost) && !isLocalHost);
  const dbSslCaPath =
    env.DB_SSL_CA_PATH || path.join(__dirname, "..", "certs", "global-bundle.pem");

  return {
    role,
    port,
    awsRegion: env.AWS_REGION || "ap-south-1",
    sqsQueueUrl: env.SQS_QUEUE_URL || "",
    db: {
      connectionString: env.DATABASE_URL || undefined,
      host: dbHost || undefined,
      port: Number(env.PGPORT) || 5432,
      database: env.PGDATABASE || undefined,
      user: env.PGUSER || undefined,
      password: env.PGPASSWORD || undefined,
      sslEnabled: dbSslEnabled,
      sslCaPath: dbSslCaPath,
    },
  };
}

module.exports = { loadConfig };
