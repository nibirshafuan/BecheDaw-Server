import { Request, Response, NextFunction } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { auth } from "../lib/auth";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";

export interface AuthenticatedRequest extends Request {
  user?: typeof auth.$Infer.Session.user;
  session?: typeof auth.$Infer.Session.session;
}

const authBaseUrl = process.env.BETTER_AUTH_URL;
const jwks = authBaseUrl
  ? createRemoteJWKSet(new URL(`${authBaseUrl.replace(/\/$/, "")}/api/auth/jwks`))
  : null;

export const authenticate = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authorization = req.headers.authorization;

    if (authorization?.startsWith("Bearer ")) {
      if (!jwks || !authBaseUrl) {
        res.status(503).json({
          success: false,
          message: "JWT verification is not configured"
        });
        return;
      }

      const token = authorization.slice(7).trim();
      if (!token) {
        res.status(401).json({
          success: false,
          message: "Bearer token is missing"
        });
        return;
      }

      const { payload } = await jwtVerify(token, jwks, {
        issuer: authBaseUrl,
        audience: authBaseUrl
      });

      if (typeof payload.sub !== "string" || !ObjectId.isValid(payload.sub)) {
        res.status(401).json({
          success: false,
          message: "Invalid authentication token"
        });
        return;
      }

      const user = await getDB()
        .collection(COLLECTIONS.USERS)
        .findOne({ _id: new ObjectId(payload.sub) });

      if (!user) {
        res.status(401).json({
          success: false,
          message: "User account not found"
        });
        return;
      }

      if (user.isBlocked) {
        res.status(403).json({
          success: false,
          message: "Your account has been blocked"
        });
        return;
      }

      req.user = {
        ...user,
        id: user._id.toString()
      } as unknown as typeof auth.$Infer.Session.user;

      next();
      return;
    }

    const session = await auth.api.getSession({
      headers: req.headers as HeadersInit
    });

    if (!session) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    if (session.user.isBlocked) {
      res.status(403).json({
        success: false,
        message: "Your account has been blocked"
      });
      return;
    }

    req.user = session.user;
    req.session = session.session;
    next();
  } catch {
    res.status(401).json({
      success: false,
      message: "Invalid or expired authentication"
    });
  }
};
