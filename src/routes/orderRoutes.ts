import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";

const router = Router();

const validId = (id: string) => ObjectId.isValid(id);

const orderNumber = () => {
  return `BC-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
};
const expirePendingStripeSessions = async (
  db: ReturnType<typeof getDB>,
  orderId: ObjectId,
  buyerId: ObjectId
) => {
  const secretKey = process.env.STRIPE_SECRET_KEY;

  if (!secretKey) {
    console.error("Stripe secret key is missing. Checkout sessions were not expired.");
    return;
  }

  const payments = await db.collection(COLLECTIONS.PAYMENTS)
    .find({
      orderId,
      buyerId,
      provider: "stripe",
      status: { $in: ["initiated", "pending"] },
      providerSessionId: { $exists: true, $ne: "" }
    })
    .toArray();

  for (const payment of payments) {
    try {
      const response = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(payment.providerSessionId)}/expire`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${secretKey}`
          }
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error("Stripe session expiration failed:", {
          sessionId: payment.providerSessionId,
          error: errorData
        });
        continue;
      }

      const now = new Date();

      const update = await db.collection(COLLECTIONS.PAYMENTS).updateOne(
        {
          _id: payment._id,
          status: { $in: ["initiated", "pending"] }
        },
        {
          $set: {
            status: "failed",
            updatedAt: now
          }
        }
      );

      if (update.modifiedCount) {
        await db.collection(COLLECTIONS.ORDERS).updateOne(
          {
            _id: orderId,
            buyerId,
            status: { $in: ["cancelled", "rejected"] },
            paymentStatus: "pending"
          },
          {
            $set: {
              paymentStatus: "failed",
              updatedAt: now
            }
          }
        );
      }
    } catch (error) {
      console.error("Stripe session expiration error:", error);
    }
  }
};

router.post("/", authenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const { listingId, shippingAddress } = req.body;

    if (!listingId || !validId(listingId)) {
      res.status(400).json({ success: false, message: "Valid listing ID is required" });
      return;
    }

    if (!shippingAddress || typeof shippingAddress !== "string" || shippingAddress.trim().length < 8) {
      res.status(400).json({ success: false, message: "A valid shipping address is required" });
      return;
    }

    const buyerId = new ObjectId(req.user!.id);
    const db = getDB();

    const listing = await db.collection(COLLECTIONS.LISTINGS).findOne({
      _id: new ObjectId(listingId),
      status: "approved"
    });

    if (!listing) {
      res.status(404).json({ success: false, message: "Listing not found or unavailable" });
      return;
    }

    if (listing.sellerId.toString() === buyerId.toString()) {
      res.status(403).json({ success: false, message: "You cannot order your own listing" });
      return;
    }

    const existingOrder = await db.collection(COLLECTIONS.ORDERS).findOne({
      listingId: new ObjectId(listingId),
      status: { $in: ["pending", "confirmed", "processing", "shipped"] }
    });

    if (existingOrder) {
      res.status(409).json({ success: false, message: "This listing already has an active order" });
      return;
    }

    const now = new Date();

    const orderId = new ObjectId();
    const listingObjectId = new ObjectId(listingId);

    const reservation = await db.collection(COLLECTIONS.LISTINGS).updateOne(
      {
        _id: listingObjectId,
        status: "approved",
        reservationOrderId: { $exists: false }
      },
      {
        $set: { reservationOrderId: orderId, updatedAt: now }
      }
    );

    if (!reservation.modifiedCount) {
      res.status(409).json({
        success: false,
        message: "This listing is already reserved or unavailable"
      });
      return;
    }

    const order = {
      _id: orderId,
      orderNumber: orderNumber(),
      buyerId,
      sellerId: listing.sellerId,
      listingId: listingObjectId,
      listingTitle: listing.title,
      listingImage: listing.images?.[0] || "",
      quantity: 1,
      unitPrice: listing.price,
      totalAmount: listing.price,
      shippingAddress: shippingAddress.trim(),
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: now,
      updatedAt: now
    };

    let result;

    try {
      result = await db.collection(COLLECTIONS.ORDERS).insertOne(order);
    } catch (insertError) {
      await db.collection(COLLECTIONS.LISTINGS).updateOne(
        { _id: listingObjectId, reservationOrderId: orderId },
        { $unset: { reservationOrderId: "" }, $set: { updatedAt: new Date() } }
      );
      throw insertError;
    }

    res.status(201).json({
      success: true,
      message: "Order placed successfully",
      data: { ...order, _id: result.insertedId }
    });
  } catch (error) {
    console.error("Place order error:", error);
    res.status(500).json({ success: false, message: "Failed to place order" });
  }
});

router.get("/my-orders", authenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const buyerId = new ObjectId(req.user!.id);
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const validStatuses = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "rejected"];
    if (status && !validStatuses.includes(status)) {
      res.status(400).json({ success: false, message: "Invalid order status" });
      return;
    }
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      res.status(400).json({ success: false, message: "Invalid pagination values" });
      return;
    }
    const filter: Record<string, unknown> = { buyerId };
    if (status) filter.status = status;

    const orders = await getDB()
      .collection(COLLECTIONS.ORDERS)
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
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
            buyerName: { $ifNull: [{ $arrayElemAt: ["$buyer.name", 0] }, "Customer"] },
            buyerEmail: { $ifNull: [{ $arrayElemAt: ["$buyer.email", 0] }, ""] }
          }
        },
        { $project: { buyer: 0 } }
      ])
      .toArray();

    res.status(200).json({
      success: true,
      message: "Your orders retrieved successfully",
      data: orders
    });
  } catch (error) {
    console.error("Get buyer orders error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve orders" });
  }
});

router.get("/seller/orders", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {

    const sellerId = new ObjectId(req.user!.id);
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const validStatuses = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "rejected"];
    if (status && !validStatuses.includes(status)) {
      res.status(400).json({ success: false, message: "Invalid order status" });
      return;
    }
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 20);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      res.status(400).json({ success: false, message: "Invalid pagination values" });
      return;
    }
    const filter: Record<string, unknown> = { sellerId };
    if (status) filter.status = status;

    const orders = await getDB()
      .collection(COLLECTIONS.ORDERS)
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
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
            buyerName: { $ifNull: [{ $arrayElemAt: ["$buyer.name", 0] }, "Customer"] },
            buyerEmail: { $ifNull: [{ $arrayElemAt: ["$buyer.email", 0] }, ""] }
          }
        },
        { $project: { buyer: 0 } }
      ])
      .toArray();

    res.status(200).json({
      success: true,
      message: "Customer orders retrieved successfully",
      data: orders
    });
  } catch (error) {
    console.error("Get seller orders error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve customer orders" });
  }
});


router.get("/admin", authenticate, authorize("admin"), async (req: AuthenticatedRequest, res) => {
  try {

    const status = typeof req.query.status === "string" ? req.query.status : "";
    const filter: Record<string, unknown> = {};

    if (status && ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "rejected"].includes(status)) {
      filter.status = status;
    }

    const orders = await getDB()
      .collection(COLLECTIONS.ORDERS)
      .aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        { $limit: 200 },
        {
          $lookup: {
            from: COLLECTIONS.USERS,
            localField: "buyerId",
            foreignField: "_id",
            as: "buyer"
          }
        },
        {
          $lookup: {
            from: COLLECTIONS.USERS,
            localField: "sellerId",
            foreignField: "_id",
            as: "seller"
          }
        },
        {
          $project: {
            orderNumber: 1,
            listingTitle: 1,
            listingImage: 1,
            totalAmount: 1,
            quantity: 1,
            status: 1,
            paymentStatus: 1,
            shippingAddress: 1,
            createdAt: 1,
            buyerName: { $arrayElemAt: ["$buyer.name", 0] },
            buyerEmail: { $arrayElemAt: ["$buyer.email", 0] },
            sellerName: { $arrayElemAt: ["$seller.name", 0] },
            sellerEmail: { $arrayElemAt: ["$seller.email", 0] }
          }
        }
      ])
      .toArray();

    res.status(200).json({
      success: true,
      message: "Admin orders retrieved successfully",
      data: orders
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to retrieve admin orders" });
  }
});
router.get("/:id", authenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id);

    if (!validId(id)) {
      res.status(400).json({ success: false, message: "Invalid order ID" });
      return;
    }

    const order = await getDB().collection(COLLECTIONS.ORDERS).findOne({
      _id: new ObjectId(id)
    });

    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }

    const userId = req.user!.id;
    const isBuyer = order.buyerId.toString() === userId;
    const isSeller = order.sellerId.toString() === userId;
    const isAdmin = req.user!.role === "admin";

    if (!isBuyer && !isSeller && !isAdmin) {
      res.status(403).json({ success: false, message: "You cannot access this order" });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Order retrieved successfully",
      data: order
    });
  } catch (error) {
    console.error("Get order details error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve order" });
  }
});

router.patch("/:id/status", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id);
    const { status } = req.body;

    if (!validId(id)) {
      res.status(400).json({ success: false, message: "Invalid order ID" });
      return;
    }

    const allowedStatuses = ["confirmed", "processing", "shipped", "delivered", "rejected"];

    if (!allowedStatuses.includes(status)) {
      res.status(400).json({ success: false, message: "Invalid order status" });
      return;
    }


    const db = getDB();
    const orderId = new ObjectId(id);
    const sellerId = new ObjectId(req.user!.id);

    const order = await db.collection(COLLECTIONS.ORDERS).findOne({
      _id: orderId,
      sellerId
    });

    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }

    const transitions: Record<string, string[]> = {
      pending: ["confirmed", "rejected"],
      confirmed: ["processing", "rejected"],
      processing: ["shipped"],
      shipped: ["delivered"]
    };

    if (!transitions[order.status]?.includes(status)) {
      res.status(400).json({
        success: false,
        message: `Cannot change order status from ${order.status} to ${status}`
      });
      return;
    }

    const now = new Date();
    const update: Record<string, unknown> = {
      status,
      updatedAt: now
    };

    if (status === "delivered") update.deliveredAt = now;

    const updateResult = await db.collection(COLLECTIONS.ORDERS).updateOne(
      { _id: orderId, sellerId, status: order.status },
      { $set: update }
    );

    if (!updateResult.modifiedCount) {
      res.status(409).json({
        success: false,
        message: "Order status changed by another request. Refresh and try again."
      });
      return;
    }

    if (status === "delivered") {
      await db.collection(COLLECTIONS.LISTINGS).updateOne(
        { _id: order.listingId, reservationOrderId: orderId },
        {
          $set: { status: "sold", updatedAt: now },
          $unset: { reservationOrderId: "" }
        }
      );
    }

    if (status === "rejected") {
      await db.collection(COLLECTIONS.LISTINGS).updateOne(
        { _id: order.listingId, reservationOrderId: orderId },
        {
          $unset: { reservationOrderId: "" },
          $set: { updatedAt: now }
        }
      );

      await expirePendingStripeSessions(db, orderId, order.buyerId);
    }

    res.status(200).json({
      success: true,
      message: `Order ${status} successfully`
    });
  } catch (error) {
    console.error("Update order status error:", error);
    res.status(500).json({ success: false, message: "Failed to update order status" });
  }
});

router.patch("/:id/cancel", authenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id);

    if (!validId(id)) {
      res.status(400).json({ success: false, message: "Invalid order ID" });
      return;
    }

    const db = getDB();
    const orderId = new ObjectId(id);
    const buyerId = new ObjectId(req.user!.id);
    const now = new Date();

    const result = await db.collection(COLLECTIONS.ORDERS).updateOne(
      {
        _id: orderId,
        buyerId,
        status: "pending"
      },
      {
        $set: { status: "cancelled", updatedAt: now }
      }
    );

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Pending order not found or cannot be cancelled"
      });
      return;
    }

    const cancelledOrder = await db.collection(COLLECTIONS.ORDERS).findOne(
      { _id: orderId, buyerId },
      { projection: { listingId: 1 } }
    );

    if (cancelledOrder?.listingId) {
      await db.collection(COLLECTIONS.LISTINGS).updateOne(
        { _id: cancelledOrder.listingId, reservationOrderId: orderId },
        {
          $unset: { reservationOrderId: "" },
          $set: { updatedAt: now }
        }
      );
    }

    await expirePendingStripeSessions(db, orderId, buyerId);

    res.status(200).json({
      success: true,
      message: "Order cancelled successfully"
    });
  } catch (error) {
    console.error("Cancel order error:", error);
    res.status(500).json({ success: false, message: "Failed to cancel order" });
  }
});

export default router;


