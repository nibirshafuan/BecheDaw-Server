
import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "./authMiddleware";

export const authorize = (...allowedRoles: string[]) => {
  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const userRole = req.user.role || "user";

    if (!allowedRoles.includes(userRole)) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource",
      });
      return;
    }

    if (
      userRole === "seller" &&
      req.user.sellerStatus !== "approved"
    ) {
      res.status(403).json({
        success: false,
        message: "Your seller account is not approved",
      });
      return;
    }

    next();
  };
};
