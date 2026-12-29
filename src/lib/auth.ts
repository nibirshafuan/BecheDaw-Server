import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { client, DATABASE_NAME } from "../config/db";

export const auth = betterAuth({
  database: mongodbAdapter(client.db(DATABASE_NAME), {
    client
  }),

  baseURL: process.env.BETTER_AUTH_URL,

  secret: process.env.BETTER_AUTH_SECRET,

  trustedOrigins: [
    process.env.CLIENT_URL || "http://localhost:3000"
  ],

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false
  },

  user: {
    modelName: "users",
    additionalFields: {
      role: {
        type: "string",
        required: true,
        defaultValue: "user",
        input: false
      },
      sellerStatus: {
        type: "string",
        required: true,
        defaultValue: "not-applied",
        input: false
      },
      isBlocked: {
        type: "boolean",
        required: true,
        defaultValue: false,
        input: false
      }
    }
  },

  session: {
    modelName: "sessions"
  },

  account: {
    modelName: "accounts"
  },

  verification: {
    modelName: "verifications"
  },

  plugins: [jwt({ jwt: { issuer: process.env.BETTER_AUTH_URL, audience: process.env.BETTER_AUTH_URL } })]
});
