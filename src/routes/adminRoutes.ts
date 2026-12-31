import { Router } from "express";
import { ObjectId } from "mongodb";
import {
  authenticate,
  AuthenticatedRequest
} from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";

const router = Router();

router.get(
  "/seller-applications",
  authenticate,
  authorize("admin"),
  async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDB();
      const status = req.query.status as string | undefined;

      const filter: Record<string, unknown> = {};

      if (status && ["pending", "approved", "rejected"].includes(status)) {
        filter.status = status;
      }

      const applications = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .find(filter)
        .sort({ createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        message: "Seller applications retrieved successfully",
        data: applications
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to retrieve seller applications"
      });
    }
  }
);

router.patch(
  "/seller-applications/:id/approve",
  authenticate,
  authorize("admin"),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid application ID"
        });
        return;
      }

      const db = getDB();
      const applicationId = new ObjectId(id);

      const application = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .findOne({ _id: applicationId });

      if (!application) {
        res.status(404).json({
          success: false,
          message: "Seller application not found"
        });
        return;
      }

      if (application.status !== "pending") {
        res.status(400).json({
          success: false,
          message: "This application has already been reviewed"
        });
        return;
      }

      const now = new Date();

      await db.collection(COLLECTIONS.SELLER_APPLICATIONS).updateOne(
        { _id: applicationId },
        {
          $set: {
            status: "approved",
            reviewedBy: new ObjectId(req.user!.id),
            reviewedAt: now,
            updatedAt: now
          }
        }
      );

      await db.collection(COLLECTIONS.USERS).updateOne(
        { _id: application.userId },
        {
          $set: {
            role: "seller",
            sellerStatus: "approved",
            shopName: application.shopName || "",
            shopDescription: application.shopDescription || "",
            businessAddress: application.businessAddress || "",
            contactNumber: application.contactNumber || "",
            updatedAt: now
          }
        }
      );

      res.status(200).json({
        success: true,
        message: "Seller application approved successfully"
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to approve seller application"
      });
    }
  }
);

router.patch(
  "/seller-applications/:id/reject",
  authenticate,
  authorize("admin"),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = req.params.id;
      const { reviewNote } = req.body;

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid application ID"
        });
        return;
      }

      if (reviewNote !== undefined && typeof reviewNote !== "string") {
        res.status(400).json({
          success: false,
          message: "Review note must be a string"
        });
        return;
      }

      const db = getDB();
      const applicationId = new ObjectId(id);

      const application = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .findOne({ _id: applicationId });

      if (!application) {
        res.status(404).json({
          success: false,
          message: "Seller application not found"
        });
        return;
      }

      if (application.status !== "pending") {
        res.status(400).json({
          success: false,
          message: "This application has already been reviewed"
        });
        return;
      }

      const now = new Date();

      await db.collection(COLLECTIONS.SELLER_APPLICATIONS).updateOne(
        { _id: applicationId },
        {
          $set: {
            status: "rejected",
            reviewNote: reviewNote?.trim() || "",
            reviewedBy: new ObjectId(req.user!.id),
            reviewedAt: now,
            updatedAt: now
          }
        }
      );

      await db.collection(COLLECTIONS.USERS).updateOne(
        { _id: application.userId },
        {
          $set: {
            sellerStatus: "rejected",
            updatedAt: now
          }
        }
      );

      res.status(200).json({
        success: true,
        message: "Seller application rejected successfully"
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to reject seller application"
      });
    }
  }
);


router.get("/users", authenticate, authorize("admin"), async (req, res) => {
  try {
    const db = getDB();
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const filter: Record<string, unknown> = {};

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } }
      ];
    }

    const users = await db.collection(COLLECTIONS.USERS)
      .find(filter, { projection: { password: 0 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    res.status(200).json({
      success: true,
      message: "Admin users retrieved successfully",
      data: users
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to retrieve users" });
  }
});

router.patch("/users/:id/block", authenticate, authorize("admin"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = req.params.id;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }

    if (id === req.user!.id) {
      res.status(400).json({ success: false, message: "You cannot block your own account" });
      return;
    }

    const result = await getDB().collection(COLLECTIONS.USERS).updateOne(
      { _id: new ObjectId(id), role: { $ne: "admin" } },
      { $set: { isBlocked: true, updatedAt: new Date() } }
    );

    if (!result.matchedCount) {
      res.status(404).json({ success: false, message: "User not found or cannot be blocked" });
      return;
    }

    res.status(200).json({ success: true, message: "User blocked successfully" });
  } catch {
    res.status(500).json({ success: false, message: "Failed to block user" });
  }
});

router.patch("/users/:id/unblock", authenticate, authorize("admin"), async (req, res) => {
  try {
    const id = req.params.id;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }

    const result = await getDB().collection(COLLECTIONS.USERS).updateOne(
      { _id: new ObjectId(id), role: { $ne: "admin" } },
      { $set: { isBlocked: false, updatedAt: new Date() } }
    );

    if (!result.matchedCount) {
      res.status(404).json({ success: false, message: "User not found or cannot be unblocked" });
      return;
    }

    res.status(200).json({ success: true, message: "User unblocked successfully" });
  } catch {
    res.status(500).json({ success: false, message: "Failed to unblock user" });
  }
});
export default router;


