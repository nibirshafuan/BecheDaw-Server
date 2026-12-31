import { Router } from "express";
import { ObjectId } from "mongodb";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";

const router = Router();

router.get("/listings", authenticate, authorize("admin"), async (req, res) => {
  try {
    const db = getDB();
    const status = typeof req.query.status === "string" ? req.query.status : "pending";

    const allowed = ["all", "pending", "approved", "rejected", "removed", "sold"];
    if (!allowed.includes(status)) {
      res.status(400).json({ success: false, message: "Invalid listing status" });
      return;
    }

    const listings = await db.collection(COLLECTIONS.LISTINGS)
      .find(status === "all" ? {} : { status })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Admin listings retrieved successfully",
      data: listings
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to retrieve listings" });
  }
});

router.patch("/listings/:id/approve", authenticate, authorize("admin"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    const db = getDB();
    const result = await db.collection(COLLECTIONS.LISTINGS).updateOne(
      { _id: new ObjectId(id), status: "pending" },
      {
        $set: {
          status: "approved",
          rejectionReason: "",
          reviewedBy: new ObjectId(req.user!.id),
          reviewedAt: new Date(),
          updatedAt: new Date()
        }
      }
    );

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Pending listing not found"
      });
      return;
    }

    res.status(200).json({ success: true, message: "Listing approved successfully" });
  } catch {
    res.status(500).json({ success: false, message: "Failed to approve listing" });
  }
});

router.patch("/listings/:id/reject", authenticate, authorize("admin"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = req.params.id;
    const { rejectionReason } = req.body;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    if (typeof rejectionReason !== "string" || !rejectionReason.trim()) {
      res.status(400).json({ success: false, message: "Rejection reason is required" });
      return;
    }

    const db = getDB();
    const result = await db.collection(COLLECTIONS.LISTINGS).updateOne(
      { _id: new ObjectId(id), status: "pending" },
      {
        $set: {
          status: "rejected",
          rejectionReason: rejectionReason.trim(),
          reviewedBy: new ObjectId(req.user!.id),
          reviewedAt: new Date(),
          updatedAt: new Date()
        }
      }
    );

    if (!result.matchedCount) {
      res.status(404).json({ success: false, message: "Pending listing not found" });
      return;
    }

    res.status(200).json({ success: true, message: "Listing rejected successfully" });
  } catch {
    res.status(500).json({ success: false, message: "Failed to reject listing" });
  }
});

export default router;
