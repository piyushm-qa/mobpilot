import http from "http";
import { Server } from "socket.io";
import envs, { allowedOrigins } from "./utils/envConfig";
import { createApp } from "./app";
import { connectDB, closeConnectionDB } from "./models";
import { initializeSocketIO } from "./socketIO";
import { queueListEnum } from "./helpers/queue";
import { shouldRunWorkers, startWorkers, stopWorkers } from "./utils/queueConfig";
import "./crons/index";
import { assertPermitKey } from "./services/permitService";

const app = createApp();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
  pingTimeout: 60000,
  pingInterval: 25000,
});
initializeSocketIO(io);

export default app;
export { io };

async function startServer() {
  // A bad permit key stops the server here, not at the first desktop sign-in.
  assertPermitKey();
  // Retries until Postgres accepts the login: the port never opens without a database.
  await connectDB();
  // The API process consumes the mail queue only (unless QUEUE_WORKERS=off). Organization schemas
  // are provisioned by the tenant worker (src/workers/tenantWorker.ts), which holds the
  // schema-owner credentials.
  if (shouldRunWorkers()) startWorkers([queueListEnum.mailQueueList]);

  server.listen(envs.PORT, () => {
    console.log(`🚀 Server running on port ${envs.PORT} (${envs.NODE_ENV})`);
    console.log(`📖 API Documentation: http://localhost:${envs.PORT}/api-docs`);
  });
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down gracefully...`);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  io.close();
  // Workers, then queues, then Redis; the database last.
  await stopWorkers();
  await closeConnectionDB();
  process.exit(0);
}

if (require.main === module) {
  startServer();
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
