import dotenv from "dotenv";
dotenv.config();

import { MongoClient, Db } from "mongodb";

const MONGODB_URI = process.env.MONGODB_URI;
export const DATABASE_NAME = process.env.MONGODB_DB_NAME || "bechedaw";

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI is not configured");
}

export const client = new MongoClient(MONGODB_URI);

let database: Db;

export const connectDB = async (): Promise<Db> => {
  try {
    await client.connect();

    database = client.db(DATABASE_NAME);

    await database.command({ ping: 1 });

    console.log("MongoDB connected successfully");
    console.log(`Database: ${DATABASE_NAME}`);

    return database;
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    throw error;
  }
};

export const getDB = (): Db => {
  if (!database) {
    throw new Error("Database is not connected");
  }

  return database;
};

export const closeDB = async (): Promise<void> => {
  await client.close();
  console.log("MongoDB connection closed");
};
