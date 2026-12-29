import { Router } from "express";
import { getDB } from "../config/db";
import { authenticate } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";
import { sendSuccess, sendError } from "../utils/apiResponse";

const router = Router();

router.use(authenticate, authorize("admin"));

router.get("/", async (_req, res) => {
  try {
    const db = getDB();

    const [
      totalUsers,
      totalBuyers,
      totalSellers,
      pendingSellers,
      totalListings,
      approvedListings,
      pendingListings,
      totalOrders,
      deliveredOrders,
      revenueResult,
      listingStatus,
      orderStatus,
      recentOrders
    ] = await Promise.all([
      db.collection("users").countDocuments(),
      db.collection("users").countDocuments({ role: "user" }),
      db.collection("users").countDocuments({ role: "seller" }),
      db.collection("users").countDocuments({ sellerStatus: "pending" }),
      db.collection("listings").countDocuments(),
      db.collection("listings").countDocuments({ status: "approved" }),
      db.collection("listings").countDocuments({ status: "pending" }),
      db.collection("orders").countDocuments(),
      db.collection("orders").countDocuments({ status: "delivered" }),

      db.collection("payments").aggregate([
        { $match: { status: "completed" } },
        { $group: { _id: null, totalRevenue: { $sum: "$amount" } } }
      ]).toArray(),

      db.collection("listings").aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]).toArray(),

      db.collection("orders").aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]).toArray(),

      db.collection("orders")
        .find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .project({
          orderNumber: 1,
          listingTitle: 1,
          totalAmount: 1,
          status: 1,
          paymentStatus: 1,
          createdAt: 1
        })
        .toArray()
    ]);

    const totalRevenue = revenueResult[0]?.totalRevenue || 0;

    return sendSuccess(res, "Admin analytics fetched successfully", {
      overview: {
        totalUsers,
        totalBuyers,
        totalSellers,
        pendingSellers,
        totalListings,
        approvedListings,
        pendingListings,
        totalOrders,
        deliveredOrders,
        totalRevenue
      },
      listingStatus,
      orderStatus,
      recentOrders
    });
  } catch (error) {
    console.error("Admin analytics error:", error);
    return sendError(res, "Failed to fetch admin analytics");
  }
});

export default router;
