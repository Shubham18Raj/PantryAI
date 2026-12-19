const mongoose = require("mongoose");
const config = require("./env");

async function connectDB() {
  const uri = config.isTest ? config.mongodbTestUri : config.mongodbUri;

  const connection = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });

  console.log(`MongoDB connected (database: ${connection.connection.name})`);

  return connection;
}

module.exports = { connectDB };
