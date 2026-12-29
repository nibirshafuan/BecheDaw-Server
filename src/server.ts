import dns from "node:dns";
dns.setServers(["8.8.8.8", "1.1.1.1"]);

import dotenv from "dotenv";
dotenv.config();

import app from "./app";
import { connectDB } from "./config/db";
import { initializeDatabase } from "./config/initDatabase";

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    const db = await connectDB();

    await initializeDatabase(db);

    app.listen(PORT, () => {
      console.log(`Bechedaw server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
};

startServer();
