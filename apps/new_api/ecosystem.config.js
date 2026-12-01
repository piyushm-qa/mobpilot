// PM2 process file for the MobPilot API.
//
// No secrets in this file. Each process loads them from the host's .env file at start-up
// (see src/utils/envConfig.ts). Only non-secret settings belong here.
//
//   pm2 start ecosystem.config.js                      # both processes
//   pm2 start ecosystem.config.js --only mobpilot-api  # API only
const fs = require("fs");
const path = require("path");

// Logs go to logs/YYYY-MM-DD. The date is read every time PM2 (re)loads this file.
const date = new Date().toISOString().slice(0, 10);
const logDir = path.join(__dirname, "logs", date);
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

const common = {
  instances: 1, // rate limits are kept in memory; raise only with a shared store
  autorestart: true,
  watch: false,
  max_memory_restart: "500M",
  restart_delay: 3000,
  time: true,
};

module.exports = {
  apps: [
    {
      ...common,
      name: "mobpilot-api",
      script: "build/src/server.js",
      log_file: `${logDir}/mobpilot-api-combined.log`,
      env: { NODE_ENV: "development", PORT: "8787", TZ: "UTC" },
      env_production: { NODE_ENV: "production", TZ: "UTC" },
    },
    {
      // Creates and migrates organization schemas. The only process that needs
      // MIGRATION_DATABASE_URL (the schema owner); the API process does not.
      ...common,
      name: "mobpilot-tenant-worker",
      script: "build/src/workers/tenantWorker.js",
      log_file: `${logDir}/mobpilot-tenant-worker-combined.log`,
      kill_timeout: 30000, // let a running provisioning job finish before a restart
      env: { NODE_ENV: "development", TZ: "UTC" },
      env_production: { NODE_ENV: "production", TZ: "UTC" },
    },
  ],
};
