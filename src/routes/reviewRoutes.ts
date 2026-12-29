import { Router, Response } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";

const router = Router();

const validId = (id: string) => ObjectId.isValid(id);

router.post("/", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { orderId, rating, comment } = req.body;

    if (!orderId || !validId(orderId)) {
      res.status(400).json({ success: false, message: "Valid order ID is required" });
      return;
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ success: false, message: "Rating must be an integer between 1 and 5" });
      return;
    }

    if (typeof comment !== "string" || comment.trim().length < 3 || comment.trim().length > 1000) {
      res.status(400).json({ success: false, message: "Review must contain 3 to 1000 characters" });
      return;
    }

    const db = getDB();
    const buyerId = new ObjectId(req.user!.id);
    const orderObjectId = new ObjectId(orderId);

    const order = await db.collection(COLLECTIONS.ORDERS).findOne({
      _id: orderObjectId,
      buyerId,
      status: "delivered"
    });

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Delivered order not found or you are not allowed to review it"
      });
      return;
    }

    const existingReview = await db.collection(COLLECTIONS.REVIEWS).findOne({
      orderId: orderObjectId
    });

    if (existingReview) {
      res.status(409).json({
        success: false,
        message: "You have already reviewed this order"
      });
      return;
    }

    const now = new Date();

    const review = {
      orderId: orderObjectId,
      listingId: order.listingId,
      buyerId,
      sellerId: order.sellerId,
      rating,
      comment: comment.trim(),
      createdAt: now,
      updatedAt: now
    };

    const result = await db.collection(COLLECTIONS.REVIEWS).insertOne(review);

    res.status(201).json({
      success: true,
      message: "Review submitted successfully",
      data: { ...review, _id: result.insertedId }
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      res.status(409).json({
        success: false,
        message: "A review already exists for this order"
      });
      return;
    }

    console.error("Create review error:", error);
    res.status(500).json({ success: false, message: "Failed to submit review" });
  }
});

router.get("/listing/:listingId", async (req, res) => {
  try {
    const listingId = String(req.params.listingId);

    if (!validId(listingId)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    const db = getDB();
    const id = new ObjectId(listingId);

    const [reviews, summary] = await Promise.all([
      db.collection(COLLECTIONS.REVIEWS)
        .find({ listingId: id })
        .sort({ createdAt: -1 })
        .toArray(),

      db.collection(COLLECTIONS.REVIEWS)
        .aggregate([
          { $match: { listingId: id } },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$rating" },
              totalReviews: { $sum: 1 },
              fiveStars: { $sum: { $cond: [{ $eq: ["$rating", 5] }, 1, 0] } },
              fourStars: { $sum: { $cond: [{ $eq: ["$rating", 4] }, 1, 0] } },
              threeStars: { $sum: { $cond: [{ $eq: ["$rating", 3] }, 1, 0] } },
              twoStars: { $sum: { $cond: [{ $eq: ["$rating", 2] }, 1, 0] } },
              oneStar: { $sum: { $cond: [{ $eq: ["$rating", 1] }, 1, 0] } }
            }
          }
        ])
        .toArray()
    ]);

    res.status(200).json({
      success: true,
      message: "Listing reviews retrieved successfully",
      data: {
        reviews,
        summary: summary[0] || {
          averageRating: 0,
          totalReviews: 0,
          fiveStars: 0,
          fourStars: 0,
          threeStars: 0,
          twoStars: 0,
          oneStar: 0
        }
      }
    });
  } catch (error) {
    console.error("Get listing reviews error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve listing reviews" });
  }
});

router.get("/seller/:sellerId", async (req, res) => {
  try {
    const sellerId = String(req.params.sellerId);

    if (!validId(sellerId)) {
      res.status(400).json({ success: false, message: "Invalid seller ID" });
      return;
    }

    const db = getDB();
    const id = new ObjectId(sellerId);

    const [reviews, summary] = await Promise.all([
      db.collection(COLLECTIONS.REVIEWS)
        .find({ sellerId: id })
        .sort({ createdAt: -1 })
        .toArray(),

      db.collection(COLLECTIONS.REVIEWS)
        .aggregate([
          { $match: { sellerId: id } },
          {
            $group: {
              _id: null,
              averageRating: { $avg: "$rating" },
              totalReviews: { $sum: 1 },
              fiveStars: { $sum: { $cond: [{ $eq: ["$rating", 5] }, 1, 0] } },
              fourStars: { $sum: { $cond: [{ $eq: ["$rating", 4] }, 1, 0] } },
              threeStars: { $sum: { $cond: [{ $eq: ["$rating", 3] }, 1, 0] } },
              twoStars: { $sum: { $cond: [{ $eq: ["$rating", 2] }, 1, 0] } },
              oneStar: { $sum: { $cond: [{ $eq: ["$rating", 1] }, 1, 0] } }
            }
          }
        ])
        .toArray()
    ]);

    res.status(200).json({
      success: true,
      message: "Seller reviews retrieved successfully",
      data: {
        reviews,
        summary: summary[0] || {
          averageRating: 0,
          totalReviews: 0,
          fiveStars: 0,
          fourStars: 0,
          threeStars: 0,
          twoStars: 0,
          oneStar: 0
        }
      }
    });
  } catch (error) {
    console.error("Get seller reviews error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve seller reviews" });
  }
});

router.get("/my-reviews", authenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const reviews = await getDB()
      .collection(COLLECTIONS.REVIEWS)
      .find({ buyerId: new ObjectId(req.user!.id) })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Your reviews retrieved successfully",
      data: reviews
    });
  } catch (error) {
    console.error("Get my reviews error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve your reviews" });
  }
});

export default router;
