import { Router } from "express";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";

const router = Router();

router.get(
  "/profile",
  authenticate,
  (req: AuthenticatedRequest, res) => {
    res.status(200).json({
      success: true,
      message: "Protected profile accessed successfully",
      data: {
        user: req.user
      }
    });
  }
);

router.get(
  "/admin",
  authenticate,
  authorize("admin"),
  (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Admin access granted"
    });
  }
);

export default router;
