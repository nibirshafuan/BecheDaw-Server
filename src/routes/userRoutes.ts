import { Router } from "express";
import {
  authenticate,
  AuthenticatedRequest
} from "../middlewares/authMiddleware";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { ObjectId } from "mongodb";
import { auth } from "../lib/auth";

const router = Router();

router.get(
  "/wishlist",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDB();
      const user = await db.collection(COLLECTIONS.USERS).findOne(
        { _id: new ObjectId(req.user!.id) },
        { projection: { wishlist: 1 } }
      );
      const ids = Array.isArray(user?.wishlist)
        ? user.wishlist.filter((id: unknown) => typeof id === "string" ? ObjectId.isValid(id) : id instanceof ObjectId)
        : [];
      const objectIds = ids.map((id: string | ObjectId) => id instanceof ObjectId ? id : new ObjectId(id));
      const listings = objectIds.length
        ? await db.collection(COLLECTIONS.LISTINGS).find({
            _id: { $in: objectIds },
            status: "approved"
          }).toArray()
        : [];
      res.status(200).json({ success: true, message: "Wishlist retrieved successfully", data: listings });
    } catch {
      res.status(500).json({ success: false, message: "Failed to retrieve wishlist" });
    }
  }
);

router.post(
  "/wishlist",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { listingId } = req.body;
      if (typeof listingId !== "string" || !ObjectId.isValid(listingId)) {
        res.status(400).json({ success: false, message: "Valid listing ID is required" });
        return;
      }
      const db = getDB();
      const listingObjectId = new ObjectId(listingId) as never;
      const listing = await db.collection(COLLECTIONS.LISTINGS).findOne({
        _id: listingObjectId,
        status: "approved"
      });
      if (!listing) {
        res.status(404).json({ success: false, message: "Listing not found" });
        return;
      }
      await db.collection(COLLECTIONS.USERS).updateOne(
        { _id: new ObjectId(req.user!.id) },
        { $addToSet: { wishlist: listingObjectId }, $set: { updatedAt: new Date() } }
      );
      res.status(200).json({ success: true, message: "Added to wishlist" });
    } catch {
      res.status(500).json({ success: false, message: "Failed to update wishlist" });
    }
  }
);

router.delete(
  "/wishlist/:listingId",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const listingId = String(req.params.listingId);
      if (!ObjectId.isValid(listingId)) {
        res.status(400).json({ success: false, message: "Invalid listing ID" });
        return;
      }
      await getDB().collection(COLLECTIONS.USERS).updateOne(
        { _id: new ObjectId(req.user!.id) },
        { $pull: { wishlist: new ObjectId(listingId) as never }, $set: { updatedAt: new Date() } }
      );
      res.status(200).json({ success: true, message: "Removed from wishlist" });
    } catch {
      res.status(500).json({ success: false, message: "Failed to remove wishlist item" });
    }
  }
);


router.get(
  "/me",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDB();

      const user = await db
        .collection(COLLECTIONS.USERS)
        .findOne(
          { _id: new ObjectId(req.user!.id) },
          { projection: { password: 0 } }
        );

      if (!user) {
        res.status(404).json({
          success: false,
          message: "User not found"
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "User profile retrieved successfully",
        data: user
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to retrieve user profile"
      });
    }
  }
);

router.patch(
  "/me",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { name, phone, address } = req.body;

      if (
        name !== undefined &&
        (typeof name !== "string" || !name.trim())
      ) {
        res.status(400).json({
          success: false,
          message: "Name must be a valid string"
        });
        return;
      }

      if (phone !== undefined && typeof phone !== "string") {
        res.status(400).json({
          success: false,
          message: "Phone must be a string"
        });
        return;
      }

      if (address !== undefined && typeof address !== "string") {
        res.status(400).json({
          success: false,
          message: "Address must be a string"
        });
        return;
      }

      const updates: Record<string, unknown> = {
        updatedAt: new Date()
      };

      if (name !== undefined) updates.name = name.trim();
      if (phone !== undefined) updates.phone = phone.trim();
      if (address !== undefined) updates.address = address.trim();

      if (Object.keys(updates).length === 1) {
        res.status(400).json({
          success: false,
          message: "No valid profile fields provided"
        });
        return;
      }

      const db = getDB();

      const result = await db
        .collection(COLLECTIONS.USERS)
        .findOneAndUpdate(
          { _id: new ObjectId(req.user!.id) },
          { $set: updates },
          {
            returnDocument: "after",
            projection: { password: 0 }
          }
        );

      if (!result) {
        res.status(404).json({
          success: false,
          message: "User not found"
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Profile updated successfully",
        data: result
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to update profile"
      });
    }
  }
);

router.post(
  "/change-password",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { currentPassword, newPassword } = req.body;

      if (
        typeof currentPassword !== "string" ||
        typeof newPassword !== "string"
      ) {
        res.status(400).json({
          success: false,
          message: "Current password and new password are required"
        });
        return;
      }

      if (newPassword.length < 8) {
        res.status(400).json({
          success: false,
          message: "New password must be at least 8 characters"
        });
        return;
      }

      await auth.api.changePassword({
        body: {
          currentPassword,
          newPassword,
          revokeOtherSessions: true
        },
        headers: req.headers as HeadersInit
      });

      res.status(200).json({
        success: true,
        message: "Password changed successfully"
      });
    } catch {
      res.status(400).json({
        success: false,
        message: "Password change failed. Check your current password."
      });
    }
  }
);

export default router;

