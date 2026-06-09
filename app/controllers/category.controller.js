const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Category = require("../models/category.model");
const Article = require("../models/article.model");
const User = require("../models/user.model");

// ✅ Auth middleware
const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided. Please log in." });
    }
    const token = authHeader.split(" ")[1];
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ message: "Invalid or expired token." });
    }
    const user = await User.findById(decoded.id).select("-password -refreshToken");
    if (!user) return res.status(401).json({ message: "User not found." });
    if (!user.isActive) return res.status(401).json({ message: "Account deactivated. Contact admin." });
    req.user = user;
    next();
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const restrictTo = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ message: `Access denied. Required role: ${roles.join(", ")}` });
  }
  next();
};

// ✅ Slug generator
const generateSlug = (text) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

// ✅ Ensure unique slug
const ensureUniqueSlug = async (baseSlug, excludeId = null) => {
  let slug = baseSlug;
  let counter = 2;
  while (true) {
    const query = { slug };
    if (excludeId) query._id = { $ne: excludeId };
    const exists = await Category.findOne(query);
    if (!exists) return slug;
    slug = `${baseSlug}-${counter}`;
    counter++;
  }
};

module.exports = function (app) {

  // ============================================================
  // PUBLIC CATEGORY ENDPOINTS (Section 5.2 of SRS)
  // ============================================================

  // ✅ GET ALL ACTIVE CATEGORIES (with article counts)
  apiRouter.post("/get-categories", async (req, res) => {
    try {
      const alldata = await Category.find({ isActive: true }).sort({ sortOrder: 1, createdAt: 1 });

      // ✅ Attach article count for each category
      const withCounts = await Promise.all(
        alldata.map(async (cat) => {
          const articleCount = await Article.countDocuments({
            category: cat._id,
            status: "published",
          });
          return { ...cat.toObject(), articleCount };
        })
      );

      res.status(200).json({
        message: "Categories fetched successfully",
        alldata: withCounts,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE CATEGORY BY SLUG (public)
  apiRouter.post("/get-category-by-slug", async (req, res) => {
    try {
      const { slug } = req.body;

      if (!slug) {
        return res.status(400).json({ message: "slug is required." });
      }

      const data = await Category.findOne({ slug, isActive: true });

      if (!data) {
        return res.status(404).json({ message: "Category not found." });
      }

      const articleCount = await Article.countDocuments({
        category: data._id,
        status: "published",
      });

      res.status(200).json({
        message: "Category fetched successfully",
        data: { ...data.toObject(), articleCount },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN CATEGORY ENDPOINTS (Section 6.2 of SRS)
  // ============================================================

  // ✅ GET ALL CATEGORIES (admin — includes inactive)
  apiRouter.post("/admin/get-all-categories", protect, async (req, res) => {
    try {
      const { search, isActive } = req.body;

      const filter = {};
      if (search) filter.name = { $regex: search, $options: "i" };
      if (isActive !== undefined) filter.isActive = isActive;

      const alldata = await Category.find(filter).sort({ sortOrder: 1, createdAt: 1 });

      // Attach article counts
      const withCounts = await Promise.all(
        alldata.map(async (cat) => {
          const articleCount = await Article.countDocuments({ category: cat._id });
          return { ...cat.toObject(), articleCount };
        })
      );

      res.status(200).json({
        message: "Categories fetched successfully",
        alldata: withCounts,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ CREATE CATEGORY (super_admin only)
  apiRouter.post("/admin/create-category", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { name, description, color, icon, sortOrder, isActive } = req.body;

      if (!name) {
        return res.status(400).json({ message: "name is required." });
      }

      const baseSlug = generateSlug(name);
      const slug = await ensureUniqueSlug(baseSlug);

      const data = await Category.create({
        name: name.trim(),
        slug,
        description,
        color,
        icon,
        sortOrder: sortOrder !== undefined ? sortOrder : 0,
        isActive: isActive !== undefined ? isActive : true,
      });

      res.status(201).json({
        message: "Category created successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE CATEGORY BY ID (admin)
  apiRouter.post("/admin/get-category", protect, async (req, res) => {
    try {
      const { categoryId } = req.body;

      if (!categoryId) {
        return res.status(400).json({ message: "categoryId is required." });
      }

      const data = await Category.findById(categoryId);
      if (!data) {
        return res.status(404).json({ message: "Category not found." });
      }

      const articleCount = await Article.countDocuments({ category: data._id });

      res.status(200).json({
        message: "Category fetched successfully",
        data: { ...data.toObject(), articleCount },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE CATEGORY (super_admin only)
  apiRouter.post("/admin/update-category", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { categoryId, name, description, color, icon, sortOrder, isActive } = req.body;

      if (!categoryId) {
        return res.status(400).json({ message: "categoryId is required." });
      }

      const category = await Category.findById(categoryId);
      if (!category) {
        return res.status(404).json({ message: "Category not found." });
      }

      const updateFields = {};
      if (name !== undefined) {
        updateFields.name = name.trim();
        // Re-generate slug only if name changed
        const baseSlug = generateSlug(name);
        updateFields.slug = await ensureUniqueSlug(baseSlug, categoryId);
      }
      if (description !== undefined) updateFields.description = description;
      if (color !== undefined) updateFields.color = color;
      if (icon !== undefined) updateFields.icon = icon;
      if (sortOrder !== undefined) updateFields.sortOrder = sortOrder;
      if (isActive !== undefined) updateFields.isActive = isActive;

      const data = await Category.findByIdAndUpdate(categoryId, updateFields, {
        new: true,
        runValidators: true,
      });

      res.status(200).json({
        message: "Category updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ REORDER CATEGORIES (super_admin only)
  // Body: { order: ["id1", "id2", "id3"] } — sets sortOrder by array position
  apiRouter.post("/admin/reorder-categories", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { order } = req.body;

      if (!order || !Array.isArray(order) || order.length === 0) {
        return res.status(400).json({ message: "order (array of category IDs) is required." });
      }

      const bulkOps = order.map((id, index) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: { sortOrder: index } },
        },
      }));

      await Category.bulkWrite(bulkOps);

      const alldata = await Category.find().sort({ sortOrder: 1 });

      res.status(200).json({
        message: "Categories reordered successfully.",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE CATEGORY (super_admin only — only if no articles assigned)
  apiRouter.post("/admin/delete-category", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { categoryId } = req.body;

      if (!categoryId) {
        return res.status(400).json({ message: "categoryId is required." });
      }

      const category = await Category.findById(categoryId);
      if (!category) {
        return res.status(404).json({ message: "Category not found." });
      }

      // ✅ Block deletion if articles are assigned (SRS business rule)
      const articleCount = await Article.countDocuments({ category: categoryId });
      if (articleCount > 0) {
        return res.status(422).json({
          message: `Cannot delete category. ${articleCount} article(s) are assigned to it. Reassign them first.`,
        });
      }

      const deletedCategory = await Category.findByIdAndDelete(categoryId);

      res.status(200).json({
        message: "Category deleted successfully.",
        deletedCategory,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};