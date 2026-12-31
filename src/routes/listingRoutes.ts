import { Router } from "express";
import { ObjectId } from "mongodb";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";

const router = Router();

const validConditions = ["new", "like-new", "good", "fair"];

router.get("/", async (req, res) => {
  try {
    const db = getDB();
    const {
      search, category, condition, location, minPrice, maxPrice,
      sort = "newest", page = "1", limit = "12"
    } = req.query;

    const pageNumber = Number(page);
    const limitNumber = Number(limit);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 ||
        !Number.isInteger(limitNumber) || limitNumber < 1 || limitNumber > 50) {
      res.status(400).json({ success: false, message: "Invalid pagination values" });
      return;
    }
    const currentPage = pageNumber;
    const pageSize = limitNumber;

    const filter: Record<string, any> = { status: "approved" };

    if (typeof search === "string" && search.trim()) {
      filter.$text = { $search: search.trim() };
    }

    if (typeof category === "string" && ObjectId.isValid(category)) {
      filter.categoryId = new ObjectId(category);
    }

    if (typeof condition === "string" && validConditions.includes(condition)) {
      filter.condition = condition;
    }

    if (typeof location === "string" && location.trim()) {
      const escapedLocation = location.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.location = { $regex: escapedLocation, $options: "i" };
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      const minimum = minPrice === undefined ? undefined : Number(minPrice);
      const maximum = maxPrice === undefined ? undefined : Number(maxPrice);
      if ((minimum !== undefined && (!Number.isFinite(minimum) || minimum < 0)) ||
          (maximum !== undefined && (!Number.isFinite(maximum) || maximum < 0)) ||
          (minimum !== undefined && maximum !== undefined && minimum > maximum)) {
        res.status(400).json({ success: false, message: "Invalid price range" });
        return;
      }
      filter.price = {};
      if (minimum !== undefined) filter.price.$gte = minimum;
      if (maximum !== undefined) filter.price.$lte = maximum;
    }

    const sortOptions: Record<string, any> = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      price_low: { price: 1 },
      price_high: { price: -1 },
      popular: { views: -1, createdAt: -1 }
    };

    const sortBy = sortOptions[String(sort)] || sortOptions.newest;

    const [listings, total] = await Promise.all([
      db.collection(COLLECTIONS.LISTINGS)
        .find(filter)
        .sort(sortBy)
        .skip((currentPage - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      db.collection(COLLECTIONS.LISTINGS).countDocuments(filter)
    ]);

    res.status(200).json({
      success: true,
      message: "Listings retrieved successfully",
      data: listings,
      pagination: {
        page: currentPage,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize)
      }
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Failed to retrieve listings"
    });
  }
});

router.get("/my-listings", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDB();
    const listings = await db.collection(COLLECTIONS.LISTINGS)
      .find({ sellerId: new ObjectId(req.user!.id) })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "My listings retrieved successfully",
      data: listings
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to retrieve listings" });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    const db = getDB();
    const listing = await db.collection(COLLECTIONS.LISTINGS).findOne({
      _id: new ObjectId(id),
      status: "approved"
    });

    if (!listing) {
      res.status(404).json({ success: false, message: "Listing not found" });
      return;
    }

    await db.collection(COLLECTIONS.LISTINGS).updateOne(
      { _id: listing._id },
      { $inc: { views: 1 } }
    );

    res.status(200).json({
      success: true,
      message: "Listing retrieved successfully",
      data: listing
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to retrieve listing" });
  }
});


const hasValidUniqueImageUrls = (images: unknown): images is string[] => {
  if (!Array.isArray(images) || images.length === 0) return false;

  const normalized: string[] = [];

  for (const image of images) {
    if (typeof image !== "string" || !image.trim()) return false;

    try {
      const parsed = new URL(image.trim());
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        !parsed.hostname
      ) return false;
    } catch {
      return false;
    }

    normalized.push(image.trim().toLowerCase());
  }

  return new Set(normalized).size === normalized.length;
};
router.post("/", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {
    const {
      categoryId, title, description, price, originalPrice,
      condition, images, location
    } = req.body;

    if (
      typeof categoryId !== "string" || !ObjectId.isValid(categoryId) ||
      typeof title !== "string" || !title.trim() ||
      typeof description !== "string" || !description.trim() ||
      typeof price !== "number" || !Number.isFinite(price) || price <= 0 ||
      !validConditions.includes(condition) ||
      !hasValidUniqueImageUrls(images) ||
      typeof location !== "string" || !location.trim()
    ) {
      res.status(400).json({
        success: false,
        message: "Please provide valid listing information"
      });
      return;
    }

    if (originalPrice !== undefined && originalPrice !== null &&
      (typeof originalPrice !== "number" || !Number.isFinite(originalPrice) || originalPrice <= 0 || originalPrice < price)) {
      res.status(400).json({
        success: false,
        message: "Original price must be a valid number greater than or equal to price"
      });
      return;
    }

    const db = getDB();
    const category = await db.collection(COLLECTIONS.CATEGORIES).findOne({
      _id: new ObjectId(categoryId),
      isActive: true
    });

    if (!category) {
      res.status(400).json({ success: false, message: "Invalid or inactive category" });
      return;
    }

    const now = new Date();
    const listing = {
      sellerId: new ObjectId(req.user!.id),
      categoryId: new ObjectId(categoryId),
      title: title.trim(),
      description: description.trim(),
      price,
      ...(typeof originalPrice === "number" && { originalPrice }),
      condition,
      images: images.map((image: string) => image.trim()),
      location: location.trim(),
      status: "pending",
      isFeatured: false,
      views: 0,
      createdAt: now,
      updatedAt: now
    };

    const result = await db.collection(COLLECTIONS.LISTINGS).insertOne(listing);

    res.status(201).json({
      success: true,
      message: "Listing submitted for admin approval",
      data: { _id: result.insertedId, ...listing }
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to create listing" });
  }
});

router.patch("/:id", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    const { categoryId, title, description, price, originalPrice, condition, images, location } = req.body;

    if (
      (title !== undefined && (typeof title !== "string" || !title.trim())) ||
      (description !== undefined && (typeof description !== "string" || !description.trim())) ||
      (price !== undefined && (typeof price !== "number" || !Number.isFinite(price) || price <= 0)) ||
      (condition !== undefined && !validConditions.includes(condition)) ||
      (images !== undefined && !hasValidUniqueImageUrls(images)) ||
      (location !== undefined && (typeof location !== "string" || !location.trim())) ||
      (categoryId !== undefined && (typeof categoryId !== "string" || !ObjectId.isValid(categoryId)))
    ) {
      res.status(400).json({ success: false, message: "Invalid listing information" });
      return;
    }

    const db = getDB();
    const listingId = new ObjectId(id);
    const existing = await db.collection(COLLECTIONS.LISTINGS).findOne({
      _id: listingId,
      sellerId: new ObjectId(req.user!.id)
    });

    if (!existing) {
      res.status(404).json({ success: false, message: "Listing not found" });
      return;
    }

    if (!["pending", "rejected"].includes(existing.status)) {
      res.status(400).json({
        success: false,
        message: "Only pending or rejected listings can be edited"
      });
      return;
    }

    if (categoryId !== undefined) {
      const category = await db.collection(COLLECTIONS.CATEGORIES).findOne({
        _id: new ObjectId(categoryId),
        isActive: true
      });
      if (!category) {
        res.status(400).json({ success: false, message: "Invalid or inactive category" });
        return;
      }
    }

    if (originalPrice !== undefined && originalPrice !== null &&
      (typeof originalPrice !== "number" || !Number.isFinite(originalPrice) ||
       originalPrice <= 0 || originalPrice < (price ?? existing.price))) {
      res.status(400).json({ success: false, message: "Invalid original price" });
      return;
    }

    const updates: Record<string, unknown> = {
      status: "pending",
      updatedAt: new Date()
    };

    if (categoryId !== undefined) updates.categoryId = new ObjectId(categoryId);
    if (title !== undefined) updates.title = title.trim();
    if (description !== undefined) updates.description = description.trim();
    if (price !== undefined) updates.price = price;
    if (originalPrice !== undefined) updates.originalPrice = originalPrice;
    if (condition !== undefined) updates.condition = condition;
    if (images !== undefined) updates.images = images.map((image: string) => image.trim());
    if (location !== undefined) updates.location = location.trim();

    const result = await db.collection(COLLECTIONS.LISTINGS).findOneAndUpdate(
      { _id: listingId },
      { $set: updates },
      { returnDocument: "after" }
    );

    res.status(200).json({
      success: true,
      message: "Listing updated and resubmitted for approval",
      data: result
    });
  } catch {
    res.status(500).json({ success: false, message: "Failed to update listing" });
  }
});

router.delete("/:id", authenticate, authorize("seller"), async (req: AuthenticatedRequest, res) => {
  try {
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: "Invalid listing ID" });
      return;
    }

    const db = getDB();
    const result = await db.collection(COLLECTIONS.LISTINGS).updateOne(
      {
        _id: new ObjectId(id),
        sellerId: new ObjectId(req.user!.id),
        status: { $in: ["pending", "rejected"] }
      },
      { $set: { status: "removed", updatedAt: new Date() } }
    );

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Listing not found or cannot be removed"
      });
      return;
    }

    res.status(200).json({ success: true, message: "Listing removed successfully" });
  } catch {
    res.status(500).json({ success: false, message: "Failed to remove listing" });
  }
});

export default router;

