require("dotenv").config({ quiet: true });
const fs = require("fs");

// TLS to the database in production and uat. The server certificate is always verified
// (.claude/docs/databases.md:58-61); set DATABASE_CA_CERT to the CA's PEM file when the
// provider's CA is not in Node's default trust store.
const env = process.env.NODE_ENV || "production";
const isSSL = env === "production" || env === "uat";
const ca = process.env.DATABASE_CA_CERT ? fs.readFileSync(process.env.DATABASE_CA_CERT, "utf8") : undefined;

// Pool budget: DB_POOL_MAX x processes x replicas must stay under Postgres max_connections
// (100 by default). Default 10 per process.
const baseConfig = {
  use_env_variable: "DATABASE_URL",
  dialect: "postgres",
  logging: false,
  warnings: false,
  pool: { max: Number(process.env.DB_POOL_MAX || 10), min: 0, acquire: 60000, idle: 30000 },
  dialectOptions: {
    idle_in_transaction_session_timeout: 60000,
    idle_session_timeout: 30000,
    ...(isSSL && {
      ssl: {
        require: true,
        rejectUnauthorized: true,
        ...(ca ? { ca } : {}),
      },
    }),
  },
};

module.exports = {
  development: { ...baseConfig },
  test: { ...baseConfig },
  staging: { ...baseConfig },
  uat: { ...baseConfig },
  production: { ...baseConfig },
};
