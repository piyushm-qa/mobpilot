"use strict";
import { Sequelize } from "sequelize";
import * as fs from "fs";
import * as path from "path";
import envs from "../utils/envConfig";
const basename = path.basename(__filename);
const env = envs.NODE_ENV;
const config = require(path.join(__dirname, "/../utils/sequelizeConfig.js"))[
  env
];

// Define interface for database object
interface DB {
  [key: string]: any;
  sequelize: Sequelize;
  Sequelize: typeof Sequelize;
}

// Initialize database object
const db: DB = {
  sequelize: {} as Sequelize,
  Sequelize: Sequelize,
};

let sequelize: Sequelize;
let isConnected = false;

// Close connection function
const closeConnectionDB = async () => {
  // Check if sequelize exists and has a close method
  if (!sequelize || typeof sequelize.close !== "function") {
    console.info(
      "\x1b[33m" + "No valid PostgreSQL connection to close" + "\x1b[0m"
    );
    return;
  }

  try {
    await sequelize.close();
    isConnected = false;
    console.info("\x1b[34m" + "PostgreSQL Disconnected" + "\x1b[0m");
  } catch (error) {
    console.error("Unable to disconnect from the database:", error);
  }
};

// Initialize Sequelize with configuration
if (!isConnected) {
  if (config.use_env_variable) {
    if (sequelize?.close) {
      sequelize.close().then(() => {
        sequelize = new Sequelize(
          process.env[config.use_env_variable] as string,
          config
        );
      });
    } else {
      sequelize = new Sequelize(
        process.env[config.use_env_variable] as string,
        config
      );
    }
  } else {
    if (sequelize?.close) {
      sequelize.close().then(() => {
        sequelize = new Sequelize(
          config.database,
          config.username,
          config.password,
          config
        );
      });
    } else {
      sequelize = new Sequelize(
        config.database,
        config.username,
        config.password,
        config
      );
    }
  }
}

// Database connection function with infinite retry logic
const connectDB = async (retryDelay = 3000) => {
  if (isConnected) {
    console.info("\x1b[33m" + "Using existing database connection" + "\x1b[0m");
    return;
  }

  let retries = 0;

  while (true) {
    // Infinite retry loop
    try {
      await sequelize.authenticate();
      isConnected = true;
      console.info("\x1b[34m" + "PostgreSQL Connected" + "\x1b[0m");
      return;
    } catch (error) {
      retries++;
      console.error(
        `Unable to connect to the database (attempt ${retries}):`,
        error
      );

      console.info(
        `\x1b[33mRetrying connection in ${retryDelay / 1000} seconds...\x1b[0m`
      );
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
};

// Load models
fs.readdirSync(__dirname)
  .filter((file: string) => {
    return (
      file.indexOf(".") !== 0 &&
      file !== basename &&
      (file.slice(-3) === ".js" || file.slice(-3) === ".ts") &&
      file.indexOf(".test.") === -1
    );
  })
  .forEach((file: string) => {
    // Import model
    const model = require(path.join(__dirname, file))(sequelize, Sequelize);
    db[model.modelName] = model;
  });

// Initialize associations
Object.keys(db).forEach((modelName: string) => {
  if (db[modelName].associate) {
    db[modelName].associate(db);
  }
});

// Organization (tenant) models: src/models/tenant/*. Loaded into db.tenant, never into db itself,
// because they only work once bound to an organization schema with tenantModel(model, schema).
// Their default schema does not exist, so an unbound query fails instead of reading public.
const tenantDir = path.join(__dirname, "tenant");
const tenant: Record<string, any> = {};
if (fs.existsSync(tenantDir)) {
  fs.readdirSync(tenantDir)
    .filter(
      (file: string) =>
        file.indexOf(".") !== 0 &&
        (file.slice(-3) === ".js" || file.slice(-3) === ".ts") &&
        !file.endsWith(".d.ts") &&
        file.indexOf(".test.") === -1
    )
    .forEach((file: string) => {
      const model = require(path.join(tenantDir, file))(sequelize, Sequelize);
      tenant[model.modelName] = model;
    });
  Object.values(tenant).forEach((model: any) => model.associate?.(tenant, db));
}
db.tenant = tenant;

// Assign sequelize instance
db.sequelize = sequelize;

export { db, connectDB, closeConnectionDB };
export type { DB };

// For CommonJS compatibility
module.exports = { db, connectDB, closeConnectionDB };
