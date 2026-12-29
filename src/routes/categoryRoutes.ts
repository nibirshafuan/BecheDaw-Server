import { Router } from "express";
import { ObjectId } from "mongodb";
import { authenticate } from "../middlewares/authMiddleware";
import { authorize } from "../middlewares/roleMiddleware";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";

const router = Router();

const createSlug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");


router.get("/admin", authenticate, authorize("admin"), async (_req, res) => {
  try {
    const categories = await getDB()
      .collection(COLLECTIONS.CATEGORIES)
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "All admin categories retrieved successfully",
      data: categories
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Failed to retrieve admin categories"
    });
  }
});
router.get("/", async (_req, res) => {
  try {
    const db = getDB();

    const categories = await db
      .collection(COLLECTIONS.CATEGORIES)
      .find({ isActive: true })
      .sort({ name: 1 })
      .toArray();

    res.status(200).json({
      success: true,
      message: "Categories retrieved successfully",
      data: categories
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Failed to retrieve categories"
    });
  }
});

router.post(
  "/",
  authenticate,
  authorize("admin"),
  async (req, res) => {
    try {
      const { name, description, image } = req.body;

      if (typeof name !== "string" || !name.trim()) {
        res.status(400).json({
          success: false,
          message: "Category name is required"
        });
        return;
      }

      if (
        description !== undefined &&
        typeof description !== "string"
      ) {
        res.status(400).json({
          success: false,
          message: "Description must be a string"
        });
        return;
      }

      if (image !== undefined && typeof image !== "string") {
        res.status(400).json({
          success: false,
          message: "Image must be a string"
        });
        return;
      }

      const db = getDB();
      const slug = createSlug(name);

      if (!slug) {
        res.status(400).json({
          success: false,
          message: "Invalid category name"
        });
        return;
      }

      const existing = await db
        .collection(COLLECTIONS.CATEGORIES)
        .findOne({ slug });

      if (existing) {
        res.status(409).json({
          success: false,
          message: "Category already exists"
        });
        return;
      }

      const now = new Date();

      const category = {
        name: name.trim(),
        slug,
        description: description?.trim() || "",
        image: image?.trim() || "",
        isActive: true,
        createdAt: now,
        updatedAt: now
      };

      const result = await db
        .collection(COLLECTIONS.CATEGORIES)
        .insertOne(category);

      res.status(201).json({
        success: true,
        message: "Category created successfully",
        data: {
          _id: result.insertedId,
          ...category
        }
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to create category"
      });
    }
  }
);

router.patch(
  "/:id",
  authenticate,
  authorize("admin"),
  async (req, res) => {
    try {
      const id = req.params.id;

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid category ID"
        });
        return;
      }

      const { name, description, image, isActive } = req.body;

      if (
        name !== undefined &&
        (typeof name !== "string" || !name.trim())
      ) {
        res.status(400).json({
          success: false,
          message: "Category name must be a valid string"
        });
        return;
      }

      if (
        description !== undefined &&
        typeof description !== "string"
      ) {
        res.status(400).json({
          success: false,
          message: "Description must be a string"
        });
        return;
      }

      if (image !== undefined && typeof image !== "string") {
        res.status(400).json({
          success: false,
          message: "Image must be a string"
        });
        return;
      }

      if (isActive !== undefined && typeof isActive !== "boolean") {
        res.status(400).json({
          success: false,
          message: "isActive must be a boolean"
        });
        return;
      }

      const updates: Record<string, unknown> = {
        updatedAt: new Date()
      };

      if (name !== undefined) {
        updates.name = name.trim();
        updates.slug = createSlug(name);
      }

      if (description !== undefined) {
        updates.description = description.trim();
      }

      if (image !== undefined) {
        updates.image = image.trim();
      }

      if (isActive !== undefined) {
        updates.isActive = isActive;
      }

      if (name !== undefined && !updates.slug) {
        res.status(400).json({
          success: false,
          message: "Invalid category name"
        });
        return;
      }

      const db = getDB();
      const categoryId = new ObjectId(id);

      if (name !== undefined) {
        const duplicate = await db
          .collection(COLLECTIONS.CATEGORIES)
          .findOne({
            slug: updates.slug,
            _id: { $ne: categoryId }
          });

        if (duplicate) {
          res.status(409).json({
            success: false,
            message: "Another category with this name already exists"
          });
          return;
        }
      }

      const result = await db
        .collection(COLLECTIONS.CATEGORIES)
        .findOneAndUpdate(
          { _id: categoryId },
          { $set: updates },
          { returnDocument: "after" }
        );

      if (!result) {
        res.status(404).json({
          success: false,
          message: "Category not found"
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Category updated successfully",
        data: result
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to update category"
      });
    }
  }
);

router.delete(
  "/:id",
  authenticate,
  authorize("admin"),
  async (req, res) => {
    try {
      const id = req.params.id;

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid category ID"
        });
        return;
      }

      const db = getDB();
      const categoryId = new ObjectId(id);

      const category = await db
        .collection(COLLECTIONS.CATEGORIES)
        .findOne({ _id: categoryId });

      if (!category) {
        res.status(404).json({
          success: false,
          message: "Category not found"
        });
        return;
      }

      const listingExists = await db
        .collection(COLLECTIONS.LISTINGS)
        .findOne({ categoryId });

      if (listingExists) {
        res.status(409).json({
          success: false,
          message: "Category cannot be deleted because listings are linked to it. Deactivate it instead."
        });
        return;
      }

      await db
        .collection(COLLECTIONS.CATEGORIES)
        .deleteOne({ _id: categoryId });

      res.status(200).json({
        success: true,
        message: "Category deleted successfully"
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Failed to delete category"
      });
    }
  }
);

export default router;

