import { Router, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";

const router = Router();

const validId = (id: string) => ObjectId.isValid(id);

const getStripeConfig = () => {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secretKey) throw new Error("STRIPE_SECRET_KEY is not configured");

  return { secretKey, webhookSecret };
};

const verifyStripeSignature = (rawBody: Buffer, signature: string, secret: string) => {
  const parts = signature.split(",");
  const timestamp = parts.find(part => part.startsWith("t="))?.slice(2);
  const signatures = parts
    .filter(part => part.startsWith("v1="))
    .map(part => part.slice(3));

  if (!timestamp || signatures.length === 0) return false;

  const timestampNumber = Number(timestamp);

  if (!Number.isFinite(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 300) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = createHmac("sha256", secret).update(signedPayload).digest();

  return signatures.some(value => {
    try {
      const received = Buffer.from(value, "hex");
      return received.length === expected.length && timingSafeEqual(received, expected);
    } catch {
      return false;
    }
  });
};

router.post("/checkout", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { orderId } = req.body;

    if (!orderId || !validId(orderId)) {
      res.status(400).json({ success: false, message: "Valid order ID is required" });
      return;
    }

    const { secretKey } = getStripeConfig();
    const db = getDB();
    const orderObjectId = new ObjectId(orderId);
    const buyerId = new ObjectId(req.user!.id);

    const order = await db.collection(COLLECTIONS.ORDERS).findOne({
      _id: orderObjectId,
      buyerId
    });

    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }

    if (["cancelled", "rejected"].includes(order.status)) {
      res.status(400).json({ success: false, message: "This order cannot be paid" });
      return;
    }

    if (order.paymentStatus === "paid") {
      res.status(409).json({ success: false, message: "This order is already paid" });
      return;
    }

    if (order.totalAmount <= 0 || !Number.isFinite(order.totalAmount)) {
      res.status(400).json({ success: false, message: "Invalid order amount" });
      return;
    }

    const existingPayment = await db.collection(COLLECTIONS.PAYMENTS).findOne({
      orderId: orderObjectId,
      status: { $in: ["initiated", "pending", "completed"] }
    });

    if (existingPayment?.status === "completed") {
      res.status(409).json({ success: false, message: "This order is already paid" });
      return;
    }

    if (existingPayment?.status === "pending" && existingPayment.providerSessionId) {
      res.status(409).json({
        success: false,
        message: "A payment session is already pending. Complete or expire that session first."
      });
      return;
    }

    const lockTime = new Date();
    const paymentLock = await db.collection(COLLECTIONS.ORDERS).updateOne(
      {
        _id: orderObjectId,
        buyerId,
        status: { $nin: ["cancelled", "rejected", "delivered"] },
        paymentStatus: { $in: ["unpaid", "failed"] }
      },
      {
        $set: { paymentStatus: "pending", updatedAt: lockTime }
      }
    );

    if (!paymentLock.modifiedCount) {
      res.status(409).json({
        success: false,
        message: "Payment is already being processed or this order cannot be paid."
      });
      return;
    }

    const transactionId = randomUUID();
    const currency = (process.env.STRIPE_CURRENCY || "bdt").toLowerCase();
    const amountInMinorUnits = Math.round(order.totalAmount * 100);

    const paymentCreatedAt = new Date();

    await db.collection(COLLECTIONS.PAYMENTS).insertOne({
      orderId: orderObjectId,
      buyerId,
      transactionId,
      provider: "stripe",
      amount: order.totalAmount,
      currency,
      status: "initiated",
      createdAt: paymentCreatedAt,
      updatedAt: paymentCreatedAt
    });
    const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

    const form = new URLSearchParams();

    form.append("mode", "payment");
    form.append("success_url", `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`);
    form.append("cancel_url", `${clientUrl}/payment/cancel?orderId=${orderId}`);
    form.append("client_reference_id", transactionId);
    form.append("metadata[orderId]", orderId);
    form.append("metadata[buyerId]", buyerId.toString());
    form.append("metadata[transactionId]", transactionId);
    form.append("line_items[0][quantity]", "1");
    form.append("line_items[0][price_data][currency]", currency);
    form.append("line_items[0][price_data][unit_amount]", String(amountInMinorUnits));
    form.append("line_items[0][price_data][product_data][name]", order.listingTitle);
    form.append("line_items[0][price_data][product_data][description]", `Order ${order.orderNumber}`);

    const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": transactionId
      },
      body: form
    });

    const stripeData = await stripeResponse.json() as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };

    if (!stripeResponse.ok || !stripeData.id || !stripeData.url) {
      const failureTime = new Date();

      await db.collection(COLLECTIONS.PAYMENTS).updateOne(
        { transactionId, orderId: orderObjectId, status: "initiated" },
        { $set: { status: "failed", updatedAt: failureTime } }
      );

      await db.collection(COLLECTIONS.ORDERS).updateOne(
        { _id: orderObjectId, buyerId, paymentStatus: "pending" },
        { $set: { paymentStatus: "failed", updatedAt: new Date() } }
      );

      console.error("Stripe checkout error:", stripeData.error?.message);
      res.status(502).json({
        success: false,
        message: stripeData.error?.message || "Unable to create Stripe checkout session"
      });
      return;
    }

    const now = new Date();

    const paymentUpdate = await db.collection(COLLECTIONS.PAYMENTS).updateOne(
      {
        transactionId,
        orderId: orderObjectId,
        status: "initiated"
      },
      {
        $set: {
          status: "pending",
          providerSessionId: stripeData.id,
          updatedAt: now
        }
      }
    );

    if (!paymentUpdate.modifiedCount) {
      console.error("Payment record could not be linked to Stripe session", {
        orderId,
        transactionId
      });

      res.status(500).json({
        success: false,
        message: "Payment session was created but could not be saved. Contact support before retrying."
      });
      return;
    }
    res.status(200).json({
      success: true,
      message: "Stripe checkout session created",
      data: {
        transactionId,
        checkoutUrl: stripeData.url,
        sessionId: stripeData.id
      }
    });
  } catch (error) {
    console.error("Create checkout error:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to create checkout session"
    });
  }
});

router.post("/webhook", async (req: Request, res: Response) => {
  try {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      res.status(503).json({ success: false, message: "Stripe webhook is not configured" });
      return;
    }
    const signature = req.headers["stripe-signature"];

    if (!webhookSecret || typeof signature !== "string") {
      res.status(400).json({ success: false, message: "Webhook configuration or signature missing" });
      return;
    }

    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ success: false, message: "Raw webhook body is required" });
      return;
    }

    if (!verifyStripeSignature(req.body, signature, webhookSecret)) {
      res.status(400).json({ success: false, message: "Invalid Stripe webhook signature" });
      return;
    }

    const event = JSON.parse(req.body.toString("utf8")) as {
      id: string;
      type: string;
      data: { object: Record<string, unknown> };
    };

    const session = event.data.object;
    const sessionId = String(session.id || "");
    const metadata = session.metadata as Record<string, string> | undefined;

    if (event.type === "checkout.session.completed") {
      if (session.payment_status !== "paid" || !metadata?.orderId || !metadata?.transactionId) {
        res.status(400).json({ success: false, message: "Payment is not verified or metadata is missing" });
        return;
      }

      if (!validId(metadata.orderId)) {
        res.status(400).json({ success: false, message: "Invalid order metadata" });
        return;
      }

      const db = getDB();
      const orderId = new ObjectId(metadata.orderId);
      const now = new Date();

      if (!sessionId || !metadata.buyerId || !validId(metadata.buyerId)) {
        res.status(400).json({ success: false, message: "Stripe session identity is incomplete" });
        return;
      }

      const buyerId = new ObjectId(metadata.buyerId);
      const payment = await db.collection(COLLECTIONS.PAYMENTS).findOne({
        transactionId: metadata.transactionId,
        orderId,
        buyerId,
        provider: "stripe"
      });

      if (!payment) {
        res.status(404).json({ success: false, message: "Payment record not found" });
        return;
      }

      if (payment.providerSessionId && payment.providerSessionId !== sessionId) {
        res.status(409).json({ success: false, message: "Stripe session does not match this payment" });
        return;
      }

      const expectedAmount = Math.round(Number(payment.amount) * 100);
      const receivedAmount = Number(session.amount_total);
      const expectedCurrency = String(payment.currency || "").toLowerCase();
      const receivedCurrency = String(session.currency || "").toLowerCase();

      if (
        !Number.isFinite(expectedAmount) ||
        !Number.isFinite(receivedAmount) ||
        receivedAmount !== expectedAmount ||
        !expectedCurrency ||
        receivedCurrency !== expectedCurrency
      ) {
        console.error("Stripe webhook amount/currency mismatch", {
          orderId: metadata.orderId,
          transactionId: metadata.transactionId
        });
        res.status(400).json({
          success: false,
          message: "Stripe payment amount or currency mismatch"
        });
        return;
      }

      const order = await db.collection(COLLECTIONS.ORDERS).findOne({
        _id: orderId,
        buyerId: payment.buyerId
      });

      if (!order) {
        res.status(404).json({
          success: false,
          message: "Order not found for this payment"
        });
        return;
      }

      const paymentIntentId = typeof session.payment_intent === "string"
        ? session.payment_intent
        : sessionId;

      const paymentUpdate = await db.collection(COLLECTIONS.PAYMENTS).updateOne(
        {
          _id: payment._id,
          status: { $in: ["initiated", "pending", "completed", "failed"] },
          $or: [
            { providerSessionId: sessionId },
            { providerSessionId: { $exists: false } },
            { providerSessionId: null }
          ]
        },
        {
          $set: {
            status: "completed",
            providerSessionId: sessionId,
            providerTransactionId: paymentIntentId,
            paymentMethod: "stripe",
            verifiedAt: payment.verifiedAt || now,
            updatedAt: now
          }
        }
      );

      const confirmedPayment = await db.collection(COLLECTIONS.PAYMENTS).findOne({
        _id: payment._id,
        status: "completed",
        providerSessionId: sessionId
      });

      if (!paymentUpdate.matchedCount || !confirmedPayment) {
        res.status(409).json({ success: false, message: "Payment record could not be reconciled" });
        return;
      }

      // Read the latest order state after payment verification.
      const latestOrder = await db.collection(COLLECTIONS.ORDERS).findOne({
        _id: orderId,
        buyerId: payment.buyerId
      });

      if (!latestOrder) {
        res.status(404).json({ success: false, message: "Order not found during payment reconciliation" });
        return;
      }

      const latestOrderIsClosed = ["cancelled", "rejected"].includes(String(latestOrder.status));

      if (latestOrderIsClosed) {
        await db.collection(COLLECTIONS.PAYMENTS).updateOne(
          { _id: payment._id, status: "completed", providerSessionId: sessionId },
          {
            $set: {
              refundRequired: true,
              refundReason: `Payment received after order was ${latestOrder.status}`,
              updatedAt: now
            }
          }
        );

        res.status(200).json({ received: true, refundRequired: true });
        return;
      }

      const orderSync = await db.collection(COLLECTIONS.ORDERS).updateOne(
        {
          _id: orderId,
          buyerId: payment.buyerId,
          status: { $nin: ["cancelled", "rejected"] },
          paymentStatus: { $in: ["pending", "unpaid", "failed"] }
        },
        { $set: { paymentStatus: "paid", updatedAt: now } }
      );

      if (!orderSync.matchedCount) {
        const orderAfterSync = await db.collection(COLLECTIONS.ORDERS).findOne({
          _id: orderId,
          buyerId: payment.buyerId
        });

        if (orderAfterSync && ["cancelled", "rejected"].includes(String(orderAfterSync.status))) {
          await db.collection(COLLECTIONS.PAYMENTS).updateOne(
            { _id: payment._id, status: "completed", providerSessionId: sessionId },
            {
              $set: {
                refundRequired: true,
                refundReason: `Payment received after order was ${orderAfterSync.status}`,
                updatedAt: now
              }
            }
          );

          res.status(200).json({ received: true, refundRequired: true });
          return;
        }
      }

      res.status(200).json({ received: true });
      return;
    }

    if (event.type === "checkout.session.expired") {
      const payment = await getDB().collection(COLLECTIONS.PAYMENTS).findOne({
        providerSessionId: sessionId,
        status: { $in: ["pending", "initiated"] }
      });

      if (payment) {
        const now = new Date();

        await getDB().collection(COLLECTIONS.PAYMENTS).updateOne(
          { _id: payment._id, status: { $in: ["pending", "initiated"] } },
          { $set: { status: "failed", updatedAt: now } }
        );

        await getDB().collection(COLLECTIONS.ORDERS).updateOne(
          { _id: payment.orderId, paymentStatus: "pending" },
          { $set: { paymentStatus: "failed", updatedAt: now } }
        );
      }
    }

    res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    res.status(500).json({ success: false, message: "Webhook processing failed" });
  }
});

router.post("/reconcile/:orderId", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orderIdValue = String(req.params.orderId);

    if (!validId(orderIdValue)) {
      res.status(400).json({ success: false, message: "Invalid order ID" });
      return;
    }

    const { secretKey } = getStripeConfig();
    const db = getDB();
    const orderId = new ObjectId(orderIdValue);
    const buyerId = new ObjectId(req.user!.id);

    const order = await db.collection(COLLECTIONS.ORDERS).findOne({
      _id: orderId,
      buyerId
    });

    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }

    const payment = await db.collection(COLLECTIONS.PAYMENTS).findOne(
      {
        orderId,
        buyerId,
        provider: "stripe",
        status: { $in: ["initiated", "pending", "completed", "failed"] },
        providerSessionId: { $exists: true, $ne: "" }
      },
      { sort: { createdAt: -1 } }
    );

    if (!payment?.providerSessionId) {
      res.status(404).json({
        success: false,
        message: "No recoverable Stripe session was found for this order"
      });
      return;
    }

    const stripeResponse = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(payment.providerSessionId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: AbortSignal.timeout(15000)
      }
    );

    const stripeData = await stripeResponse.json() as {
      id?: string;
      status?: string;
      payment_status?: string;
      amount_total?: number;
      currency?: string;
      payment_intent?: string | null;
      metadata?: Record<string, string>;
      error?: { message?: string };
    };

    if (!stripeResponse.ok || stripeData.id !== payment.providerSessionId) {
      console.error("Stripe reconciliation lookup failed:", stripeData.error?.message);
      res.status(502).json({
        success: false,
        message: "Unable to verify the Stripe session. Please try again later."
      });
      return;
    }

    const metadata = stripeData.metadata || {};
    const amountMatches = Number(stripeData.amount_total) === Math.round(Number(payment.amount) * 100);
    const currencyMatches = String(stripeData.currency || "").toLowerCase() === String(payment.currency).toLowerCase();
    const metadataMatches =
      metadata.orderId === orderId.toString() &&
      metadata.buyerId === buyerId.toString() &&
      metadata.transactionId === payment.transactionId;

    if (!amountMatches || !currencyMatches || !metadataMatches) {
      console.error("Stripe reconciliation validation failed", { orderId: orderIdValue });
      res.status(409).json({
        success: false,
        message: "Stripe session details do not match the stored payment"
      });
      return;
    }

    const now = new Date();

    if (stripeData.payment_status === "paid") {
      const paymentUpdate = await db.collection(COLLECTIONS.PAYMENTS).updateOne(
        {
          _id: payment._id,
          status: { $in: ["initiated", "pending", "completed", "failed"] },
          providerSessionId: payment.providerSessionId
        },
        {
          $set: {
            status: "completed",
            providerTransactionId: stripeData.payment_intent || payment.providerSessionId,
            paymentMethod: "stripe",
            verifiedAt: payment.verifiedAt || now,
            updatedAt: now
          }
        }
      );

      const confirmedPayment = await db.collection(COLLECTIONS.PAYMENTS).findOne({
        _id: payment._id,
        status: "completed",
        providerSessionId: payment.providerSessionId
      });

      if (!paymentUpdate.matchedCount || !confirmedPayment) {
        res.status(409).json({
          success: false,
          message: "Payment record could not be reconciled. Please contact support."
        });
        return;
      }

      // Re-read order state after Stripe verification to avoid stale status decisions.
      const latestOrder = await db.collection(COLLECTIONS.ORDERS).findOne({
        _id: orderId,
        buyerId
      });

      if (!latestOrder) {
        res.status(404).json({ success: false, message: "Order not found during reconciliation" });
        return;
      }

      const latestOrderIsClosed = ["cancelled", "rejected"].includes(String(latestOrder.status));

      if (latestOrderIsClosed) {
        await db.collection(COLLECTIONS.PAYMENTS).updateOne(
          { _id: payment._id, status: "completed", providerSessionId: payment.providerSessionId },
          {
            $set: {
              refundRequired: true,
              refundReason: `Payment received after order was ${latestOrder.status}`,
              updatedAt: now
            }
          }
        );
      } else {
        const orderSync = await db.collection(COLLECTIONS.ORDERS).updateOne(
          {
            _id: orderId,
            buyerId,
            status: { $nin: ["cancelled", "rejected"] },
            paymentStatus: { $in: ["pending", "unpaid", "failed"] }
          },
          { $set: { paymentStatus: "paid", updatedAt: now } }
        );

        if (!orderSync.matchedCount) {
          const orderAfterSync = await db.collection(COLLECTIONS.ORDERS).findOne({
            _id: orderId,
            buyerId
          });

          if (orderAfterSync && ["cancelled", "rejected"].includes(String(orderAfterSync.status))) {
            await db.collection(COLLECTIONS.PAYMENTS).updateOne(
              { _id: payment._id, status: "completed", providerSessionId: payment.providerSessionId },
              {
                $set: {
                  refundRequired: true,
                  refundReason: `Payment received after order was ${orderAfterSync.status}`,
                  updatedAt: now
                }
              }
            );

            res.status(200).json({
              success: true,
              status: "refund_required",
              message: "Payment was received after the order closed. Contact support for a refund."
            });
            return;
          }
        }
      }

      res.status(200).json({
        success: true,
        status: latestOrderIsClosed ? "refund_required" : "paid",
        message: latestOrderIsClosed
          ? "Payment was received after the order closed. Contact support for a refund."
          : "Payment verified and order status synchronized."
      });
      return;
    }

    if (stripeData.status === "expired") {
      await db.collection(COLLECTIONS.PAYMENTS).updateOne(
        { _id: payment._id, status: { $in: ["initiated", "pending"] } },
        { $set: { status: "failed", updatedAt: now } }
      );

      await db.collection(COLLECTIONS.ORDERS).updateOne(
        {
          _id: orderId,
          buyerId,
          paymentStatus: "pending",
          status: { $nin: ["cancelled", "rejected"] }
        },
        { $set: { paymentStatus: "failed", updatedAt: now } }
      );

      res.status(200).json({
        success: true,
        status: "expired",
        message: "The Stripe checkout session has expired."
      });
      return;
    }

    res.status(200).json({
      success: true,
      status: "pending",
      message: "Stripe has not confirmed a completed payment yet."
    });
  } catch (error) {
    console.error("Stripe payment reconciliation error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to reconcile payment status"
    });
  }
});

router.get("/my-payments", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const payments = await getDB()
      .collection(COLLECTIONS.PAYMENTS)
      .find({ buyerId: new ObjectId(req.user!.id) })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Payment history retrieved successfully",
      data: payments
    });
  } catch (error) {
    console.error("Payment history error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve payment history" });
  }
});

router.get("/:orderId", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orderId = String(req.params.orderId);

    if (!validId(orderId)) {
      res.status(400).json({ success: false, message: "Invalid order ID" });
      return;
    }

    const payments = await getDB()
      .collection(COLLECTIONS.PAYMENTS)
      .find({
        orderId: new ObjectId(orderId),
        buyerId: new ObjectId(req.user!.id)
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Payment records retrieved successfully",
      data: payments
    });
  } catch (error) {
    console.error("Get payment details error:", error);
    res.status(500).json({ success: false, message: "Failed to retrieve payment records" });
  }
});

export default router;
