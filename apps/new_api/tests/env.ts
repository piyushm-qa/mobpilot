// Runs before every test file's modules load, so src/utils/envConfig.ts sees the test settings.
import { testEnv } from "./testEnv";

Object.assign(process.env, testEnv());
