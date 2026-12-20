const http = require("node:http");
const path = require("node:path");

// Load environment variables before importing config so validation sees backend/.env
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

const config = require("./src/config/env");
const { connectDB } = require("./src/config/db");
const {
  runDeletingAccountRecoverySweep,
} = require("./src/services/accountCleanupService");
const app = require("./src/app");

const server = http.createServer(app);

server.on("error", (error) => {
  if (error.syscall !== "listen") {
    console.error("Server error:", error);
    process.exit(1);
  }

  switch (error.code) {
    case "EADDRINUSE":
      console.error(
        `Port ${config.port} is already in use. Stop the existing process or set a different PORT.`
      );
      break;
    case "EACCES":
      console.error(`Port ${config.port} requires elevated privileges.`);
      break;
    default:
      console.error(
        `Failed to start server on port ${config.port}:`,
        error.message
      );
  }

  process.exit(1);
});

async function startServer() {
  try {
    await connectDB();
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error.message);
    process.exit(1);
  }

  server.listen(config.port, () => {
    console.log(
      `PantryAI API server running on port ${config.port} (${config.nodeEnv})`
    );
  });

  if (!config.isTest) {
    // Non-blocking best-effort startup recovery sweep for interrupted deletions
    runDeletingAccountRecoverySweep()
      .then((summary) => {
        if (!summary.skipped && summary.processed > 0) {
          console.log(
            `[Cleanup] Startup recovery sweep: processed=${summary.processed} deleted=${summary.deleted} failed=${summary.failed}`
          );
        }
      })
      .catch((error) => {
        console.error(
          "[Cleanup] Startup recovery sweep failed:",
          error && error.code ? error.code : error && error.name
        );
      });
  }
}

startServer();
