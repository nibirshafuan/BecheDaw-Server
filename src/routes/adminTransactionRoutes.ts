import { Router } from "express";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { authenticate } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";

const router = Router();

router.use(authenticate, authorize("admin"));

const allowedStatuses = [
  "initiated",
  "pending",
  "completed",
  "failed",
  "refunded"
];

router.get("/", async (req, res) => {
  try {
    const db = getDB();

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(5, Number(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const status =
      typeof req.query.status === "string" ? req.query.status : "";

    const provider =
      typeof req.query.provider === "string" ? req.query.provider : "";

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 100)
        : "";

    const refundRequired = req.query.refundRequired === "true";

    const match: Record<string, unknown> = {};

    if (status && allowedStatuses.includes(status)) {
      match.status = status;
    }

    if (provider) {
      match.provider = provider;
    }

    if (refundRequired) {
      match.refundRequired = true;
    }

    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const pipeline: Record<string, unknown>[] = [
      { $match: match },
      {
        $lookup: {
          from: COLLECTIONS.ORDERS,
          localField: "orderId",
          foreignField: "_id",
          as: "order"
        }
      },
      {
        $lookup: {
          from: COLLECTIONS.USERS,
          localField: "buyerId",
          foreignField: "_id",
          as: "buyer"
        }
      },
      {
        $addFields: {
          order: { $arrayElemAt: ["$order", 0] },
          buyer: { $arrayElemAt: ["$buyer", 0] }
        }
      }
    ];

    if (escapedSearch) {
      pipeline.push({
        $match: {
          $or: [
            { transactionId: { $regex: escapedSearch, $options: "i" } },
            { providerTransactionId: { $regex: escapedSearch, $options: "i" } },
            { providerSessionId: { $regex: escapedSearch, $options: "i" } },
            { "order.orderNumber": { $regex: escapedSearch, $options: "i" } },
            { "buyer.name": { $regex: escapedSearch, $options: "i" } },
            { "buyer.email": { $regex: escapedSearch, $options: "i" } }
          ]
        }
      });
    }

    const result = await db.collection(COLLECTIONS.PAYMENTS)
      .aggregate([
        ...pipeline,
        {
          $facet: {
            items: [
              { $sort: { createdAt: -1 } },
              { $skip: skip },
              { $limit: limit },
              {
                $project: {
                  transactionId: 1,
                  provider: 1,
                  amount: 1,
                  currency: 1,
                  status: 1,
                  paymentMethod: 1,
                  providerSessionId: 1,
                  providerTransactionId: 1,
                  verifiedAt: 1,
                  refundedAt: 1,
                  refundRequired: 1,
                  refundReason: 1,
                  createdAt: 1,
                  updatedAt: 1,
                  orderNumber: "$order.orderNumber",
                  orderStatus: "$order.status",
                  buyerName: "$buyer.name",
                  buyerEmail: "$buyer.email"
                }
              }
            ],
            count: [{ $count: "total" }]
          }
        }
      ])
      .toArray();

    const items = result[0]?.items || [];
    const total = result[0]?.count?.[0]?.total || 0;

    const [
      totalTransactions,
      completed,
      pending,
      failed,
      refunded,
      refundRequiredCount,
      completedAmount
    ] = await Promise.all([
      db.collection(COLLECTIONS.PAYMENTS).countDocuments(),
      db.collection(COLLECTIONS.PAYMENTS).countDocuments({ status: "completed" }),
      db.collection(COLLECTIONS.PAYMENTS).countDocuments({
        status: { $in: ["initiated", "pending"] }
      }),
      db.collection(COLLECTIONS.PAYMENTS).countDocuments({ status: "failed" }),
      db.collection(COLLECTIONS.PAYMENTS).countDocuments({ status: "refunded" }),
      db.collection(COLLECTIONS.PAYMENTS).countDocuments({ refundRequired: true }),
      db.collection(COLLECTIONS.PAYMENTS).aggregate([
        { $match: { status: "completed" } },
        { $group: { _id: null, total: { $sum: "$amount" } } }
      ]).toArray()
    ]);

    res.status(200).json({
      success: true,
      message: "Admin transactions retrieved successfully",
      data: {
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        },
        stats: {
          totalTransactions,
          completed,
          pending,
          failed,
          refunded,
          refundRequired: refundRequiredCount,
          completedAmount: completedAmount[0]?.total || 0
        }
      }
    });
  } catch (error) {
    console.error("Admin transactions error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to retrieve transactions"
    });
  }
});

export default router;