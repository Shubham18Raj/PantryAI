const path = require("node:path");
const mongoose = require("mongoose");

require("dotenv").config({
  path: path.resolve(__dirname, "../../.env"),
  quiet: true,
});

const { connectDB } = require("../config/db");
const {
  runDeletingAccountRecoverySweep,
} = require("../services/accountCleanupService");

async function main() {
  try {
    await connectDB();
    const summary = await runDeletingAccountRecoverySweep();
    console.log(
      `Deleting-account recovery sweep complete: processed=${summary.processed} deleted=${summary.deleted} alreadyDeleted=${summary.alreadyDeleted} refused=${summary.refused} failed=${summary.failed} skipped=${summary.skipped}`
    );
    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      "Deleting-account recovery sweep failed:",
      error && error.code ? error.code : error && error.name
    );
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

main();
