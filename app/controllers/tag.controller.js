const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Tag = require("../models/tag.model");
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
    const exists = await Tag.findOne(query);
    if (!exists) return slug;
    slug = `${baseSlug}-${counter}`;
    counter++;
  }
};

module.exports = function (app) {

  // ============================================================
  // PUBLIC TAG ENDPOINTS
  // ============================================================

  // ✅ GET ALL TAGS (public — sorted by count desc)
  apiRouter.post("/get-tags", async (req, res) => {
    try {
      const { limit } = req.body;

      const query = Tag.find().sort({ count: -1, name: 1 });
      if (limit) query.limit(Number(limit));

      const alldata = await query;

      res.status(200).json({
        message: "Tags fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE TAG BY SLUG (public)
  apiRouter.post("/get-tag-by-slug", async (req, res) => {
    try {
      const { slug } = req.body;

      if (!slug) {
        return res.status(400).json({ message: "slug is required." });
      }

      const data = await Tag.findOne({ slug });
      if (!data) {
        return res.status(404).json({ message: "Tag not found." });
      }

      res.status(200).json({
        message: "Tag fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN TAG ENDPOINTS
  // ============================================================

  // ✅ GET ALL TAGS (admin — with search)
  apiRouter.post("/admin/get-all-tags", protect, async (req, res) => {
    try {
      const { search, page = 1, limit = 20 } = req.body;

      const filter = {};
      if (search) filter.name = { $regex: search, $options: "i" };

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Tag.countDocuments(filter);
      const alldata = await Tag.find(filter)
        .sort({ count: -1, name: 1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Tags fetched successfully",
        alldata,
        pagination: {
          total,
          page: Number(page),
          pages: Math.ceil(total / Number(limit)),
          limit: Number(limit),
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ CREATE TAG (editor+)
  apiRouter.post("/admin/create-tag", protect, restrictTo("super_admin", "editor"), async (req, res) => {
    try {
      const { name } = req.body;

      if (!name) {
        return res.status(400).json({ message: "name is required." });
      }

      const baseSlug = generateSlug(name);
      const slug = await ensureUniqueSlug(baseSlug);

      // Check for duplicate name (case-insensitive)
      const existing = await Tag.findOne({ name: { $regex: `^${name.trim()}$`, $options: "i" } });
      if (existing) {
        return res.status(409).json({ message: "A tag with that name already exists." });
      }

      const data = await Tag.create({ name: name.trim(), slug });

      res.status(201).json({
        message: "Tag created successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE TAG (editor+)
  apiRouter.post("/admin/update-tag", protect, restrictTo("super_admin", "editor"), async (req, res) => {
    try {
      const { tagId, name } = req.body;

      if (!tagId) {
        return res.status(400).json({ message: "tagId is required." });
      }

      const tag = await Tag.findById(tagId);
      if (!tag) {
        return res.status(404).json({ message: "Tag not found." });
      }

      const updateFields = {};
      if (name !== undefined) {
        updateFields.name = name.trim();
        const baseSlug = generateSlug(name);
        updateFields.slug = await ensureUniqueSlug(baseSlug, tagId);
      }

      const data = await Tag.findByIdAndUpdate(tagId, updateFields, {
        new: true,
        runValidators: true,
      });

      res.status(200).json({
        message: "Tag updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE TAG (super_admin only)
  apiRouter.post("/admin/delete-tag", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { tagId } = req.body;

      if (!tagId) {
        return res.status(400).json({ message: "tagId is required." });
      }

      const tag = await Tag.findById(tagId);
      if (!tag) {
        return res.status(404).json({ message: "Tag not found." });
      }

      // ✅ Also remove this tag from all articles that use it
      await Article.updateMany(
        { tags: tag.name },
        { $pull: { tags: tag.name } }
      );

      const deletedTag = await Tag.findByIdAndDelete(tagId);

      res.status(200).json({
        message: "Tag deleted successfully.",
        deletedTag,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ SYNC TAG COUNTS (super_admin — recalculates count for all tags from articles)
  apiRouter.post("/admin/sync-tag-counts", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const tags = await Tag.find();

      const updateOps = await Promise.all(
        tags.map(async (tag) => {
          const count = await Article.countDocuments({
            tags: tag.name,
            status: "published",
          });
          return Tag.findByIdAndUpdate(tag._id, { count });
        })
      );

      res.status(200).json({
        message: `Tag counts synced for ${updateOps.length} tag(s).`,
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};