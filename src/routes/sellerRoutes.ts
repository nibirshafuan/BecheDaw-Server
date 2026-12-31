import { Router } from "express";
import { ObjectId } from "mongodb";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";
import { getDB } from "../config/db";
import { authorize } from "../middlewares/roleMiddleware";
import { COLLECTIONS } from "../config/collections";

const router = Router();

router.post(
  "/apply",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { shopName, shopDescription, businessAddress, contactNumber } = req.body;

      if (
        typeof shopName !== "string" ||
        typeof shopDescription !== "string" ||
        typeof businessAddress !== "string" ||
        typeof contactNumber !== "string" ||
        !shopName.trim() ||
        !shopDescription.trim() ||
        !businessAddress.trim() ||
        !contactNumber.trim()
      ) {
        res.status(400).json({
          success: false,
          message: "All seller application fields are required"
        });
        return;
      }

      const db = getDB();
      const userId = new ObjectId(req.user!.id);

      const user = await db
        .collection(COLLECTIONS.USERS)
        .findOne({ _id: userId });

      if (!user) {
        res.status(404).json({
          success: false,
          message: "User not found"
        });
        return;
      }

      if (user.role === "admin" || user.role === "seller") {
        res.status(400).json({
          success: false,
          message: "Your account already has seller or admin access"
        });
        return;
      }

      if (user.sellerStatus === "approved") {
        res.status(400).json({
          success: false,
          message: "Your seller application is already approved"
        });
        return;
      }

      const existingApplication = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .findOne({
          userId,
          status: "pending"
        });

      if (existingApplication) {
        res.status(409).json({
          success: false,
          message: "You already have a pending seller application"
        });
        return;
      }

      const now = new Date();

      const application = {
        userId,
        shopName: shopName.trim(),
        shopDescription: shopDescription.trim(),
        businessAddress: businessAddress.trim(),
        contactNumber: contactNumber.trim(),
        status: "pending",
        createdAt: now,
        updatedAt: now
      };

      const result = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .insertOne(application);

      await db
        .collection(COLLECTIONS.USERS)
        .updateOne(
          { _id: userId },
          {
            $set: {
              sellerStatus: "pending",
              updatedAt: now
            }
          }
        );

      res.status(201).json({
        success: true,
        message: "Seller application submitted successfully",
        data: {
          applicationId: result.insertedId,
          ...application
        }
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to submit seller application"
      });
    }
  }
);

router.get(
  "/application/me",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDB();
      const userId = new ObjectId(req.user!.id);

      const application = await db
        .collection(COLLECTIONS.SELLER_APPLICATIONS)
        .findOne(
          { userId },
          { sort: { createdAt: -1 } }
        );

      if (!application) {
        res.status(404).json({
          success: false,
          message: "No seller application found"
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Seller application retrieved successfully",
        data: application
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to retrieve seller application"
      });
    }
  }
);


router.get(
  "/shop/me",
  authenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      if (req.user?.role !== "seller") {
        res.status(403).json({ success: false, message: "Seller access required" });
        return;
      }

      const db = getDB();
      const userId = new ObjectId(req.user.id);

      const user = await db.collection(COLLECTIONS.USERS).findOne({ _id: userId });

      if (!user) {
        res.status(404).json({ success: false, message: "Seller account not found" });
        return;
      }

      let data = {
        shopName: user.shopName || "",
        shopDescription: user.shopDescription || "",
        businessAddress: user.businessAddress || "",
        contactNumber: user.contactNumber || ""
      };

      if (!data.shopName || !data.shopDescription || !data.businessAddress || !data.contactNumber) {
        const application = await db.collection(COLLECTIONS.SELLER_APPLICATIONS).findOne(
          { userId, status: "approved" },
          { sort: { reviewedAt: -1, updatedAt: -1 } }
        );

        if (application) {
          data = {
            shopName: data.shopName || application.shopName || "",
            shopDescription: data.shopDescription || application.shopDescription || "",
            businessAddress: data.businessAddress || application.businessAddress || "",
            contactNumber: data.contactNumber || application.contactNumber || ""
          };

          await db.collection(COLLECTIONS.USERS).updateOne(
            { _id: userId },
            { $set: { ...data, updatedAt: new Date() } }
          );
        }
      }

      res.status(200).json({ success: true, data });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to retrieve shop information"
      });
    }
  }
);
router.patch(
  "/shop/me",
  authenticate,
  authorize("seller"),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { shopName, shopDescription, businessAddress, contactNumber } = req.body;

      if (
        typeof shopName !== "string" || !shopName.trim() ||
        typeof shopDescription !== "string" || !shopDescription.trim() ||
        typeof businessAddress !== "string" || !businessAddress.trim() ||
        typeof contactNumber !== "string" || !contactNumber.trim()
      ) {
        res.status(400).json({ success: false, message: "All shop fields are required" });
        return;
      }

      const data = {
        shopName: shopName.trim(),
        shopDescription: shopDescription.trim(),
        businessAddress: businessAddress.trim(),
        contactNumber: contactNumber.trim()
      };

      const result = await getDB().collection(COLLECTIONS.USERS).updateOne(
        { _id: new ObjectId(req.user!.id), role: "seller" },
        { $set: { ...data, updatedAt: new Date() } }
      );

      if (!result.matchedCount) {
        res.status(404).json({ success: false, message: "Seller account not found" });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Shop information updated successfully",
        data
      });
    } catch {
      res.status(500).json({ success: false, message: "Failed to update shop information" });
    }
  }
);

export default router;



