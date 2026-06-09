const express = require("express");
const apiRouter = express.Router();

const Article = require("../models/article.model");
const User = require("../models/user.model");

// ✅ Auth middleware (copy from user.controller or import from shared middleware)
const jwt = require("jsonwebtoken");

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

// ✅ In-memory view cooldown (1 hour per IP + article) — replace with Redis in production
const viewCooldown = new Map(); // key: `${ip}:${articleId}`

// ✅ Slug generator from title
const generateSlug = (title) =>
  title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

// ✅ Ensure unique slug (append -2, -3 if collision)
const ensureUniqueSlug = async (baseSlug, excludeId = null) => {
  let slug = baseSlug;
  let counter = 2;
  while (true) {
    const query = { slug };
    if (excludeId) query._id = { $ne: excludeId };
    const exists = await Article.findOne(query);
    if (!exists) return slug;
    slug = `${baseSlug}-${counter}`;
    counter++;
  }
};

module.exports = function (app) {

  // ============================================================
  // PUBLIC ARTICLE ENDPOINTS (Section 5.1 of SRS)
  // ============================================================

  // ✅ LIST PUBLISHED ARTICLES (with filters, pagination, search, sort)
  apiRouter.post("/get-articles", async (req, res) => {
    try {
      const {
        page = 1,
        limit = 10,
        category,
        tag,
        search,
        sort = "-publishedAt",
      } = req.body;

      const filter = { status: "published" };

      if (category) filter.category = category;
      if (tag) filter.tags = { $in: [tag] };
      if (search) {
        filter.$or = [
          { title: { $regex: search, $options: "i" } },
          { excerpt: { $regex: search, $options: "i" } },
          { content: { $regex: search, $options: "i" } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Article.countDocuments(filter);
      const alldata = await Article.find(filter)
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content") // exclude heavy content on listing
        .sort(sort)
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Articles fetched successfully",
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

  // ✅ GET SINGLE ARTICLE BY SLUG (increments view counter)
  apiRouter.post("/get-article-by-slug", async (req, res) => {
    try {
      const { slug } = req.body;

      if (!slug) {
        return res.status(400).json({ message: "slug is required." });
      }

      const data = await Article.findOne({ slug, status: "published" })
        .populate("category", "name slug color icon")
        .populate("author", "name avatar");

      if (!data) {
        return res.status(404).json({ message: "Article not found." });
      }

      // ✅ View counter with 1-hour cooldown per IP + article (SRS 8.2)
      const ip = req.ip;
      const cooldownKey = `${ip}:${data._id}`;
      const lastView = viewCooldown.get(cooldownKey);
      const ONE_HOUR = 60 * 60 * 1000;

      if (!lastView || Date.now() - lastView > ONE_HOUR) {
        await Article.findByIdAndUpdate(data._id, { $inc: { views: 1 } });
        viewCooldown.set(cooldownKey, Date.now());
      }

      res.status(200).json({
        message: "Article fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET FEATURED ARTICLES (homepage hero)
  apiRouter.post("/get-featured-articles", async (req, res) => {
    try {
      const { limit = 5 } = req.body;

      const alldata = await Article.find({ status: "published", isFeatured: true })
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .limit(Number(limit));

      res.status(200).json({
        message: "Featured articles fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET LATEST ARTICLES
  apiRouter.post("/get-latest-articles", async (req, res) => {
    try {
      const { limit = 10 } = req.body;

      const alldata = await Article.find({ status: "published" })
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .limit(Number(limit));

      res.status(200).json({
        message: "Latest articles fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET POPULAR ARTICLES (top by views, last 30 days)
  apiRouter.post("/get-popular-articles", async (req, res) => {
    try {
      const { limit = 10 } = req.body;

      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const alldata = await Article.find({
        status: "published",
        publishedAt: { $gte: thirtyDaysAgo },
      })
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-views")
        .limit(Number(limit));

      res.status(200).json({
        message: "Popular articles fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET RELATED ARTICLES (same category as given slug)
  apiRouter.post("/get-related-articles", async (req, res) => {
    try {
      const { slug, limit = 5 } = req.body;

      if (!slug) {
        return res.status(400).json({ message: "slug is required." });
      }

      const article = await Article.findOne({ slug, status: "published" });
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      const alldata = await Article.find({
        status: "published",
        category: article.category,
        _id: { $ne: article._id },
      })
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .limit(Number(limit));

      res.status(200).json({
        message: "Related articles fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET ARTICLES BY CATEGORY SLUG
  apiRouter.post("/get-articles-by-category", async (req, res) => {
    try {
      const { categorySlug, page = 1, limit = 10 } = req.body;

      if (!categorySlug) {
        return res.status(400).json({ message: "categorySlug is required." });
      }

      // Lookup category by slug first
      const Category = require("../models/category.model");
      const category = await Category.findOne({ slug: categorySlug, isActive: true });
      if (!category) {
        return res.status(404).json({ message: "Category not found." });
      }

      const filter = { status: "published", category: category._id };
      const skip = (Number(page) - 1) * Number(limit);
      const total = await Article.countDocuments(filter);
      const alldata = await Article.find(filter)
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Articles fetched successfully",
        alldata,
        category,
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

  // ✅ GET ARTICLES BY TAG
  apiRouter.post("/get-articles-by-tag", async (req, res) => {
    try {
      const { tag, page = 1, limit = 10 } = req.body;

      if (!tag) {
        return res.status(400).json({ message: "tag is required." });
      }

      const filter = { status: "published", tags: { $in: [tag] } };
      const skip = (Number(page) - 1) * Number(limit);
      const total = await Article.countDocuments(filter);
      const alldata = await Article.find(filter)
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Articles fetched successfully",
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

  // ✅ SEARCH ARTICLES (full-text via title, excerpt, content)
  apiRouter.post("/search-articles", async (req, res) => {
    try {
      const { q, page = 1, limit = 10 } = req.body;

      if (!q || q.trim() === "") {
        return res.status(400).json({ message: "Search query (q) is required." });
      }

      const filter = {
        status: "published",
        $or: [
          { title: { $regex: q, $options: "i" } },
          { excerpt: { $regex: q, $options: "i" } },
          { content: { $regex: q, $options: "i" } },
          { tags: { $in: [new RegExp(q, "i")] } },
        ],
      };

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Article.countDocuments(filter);
      const alldata = await Article.find(filter)
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("-content")
        .sort("-publishedAt")
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Search results fetched successfully",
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

  // ============================================================
  // ADMIN ARTICLE ENDPOINTS (Section 6.1 of SRS)
  // ============================================================

  // ✅ GET ALL ARTICLES (admin — all statuses, full filter)
  apiRouter.post("/admin/get-all-articles", protect, async (req, res) => {
    try {
      const {
        page = 1,
        limit = 10,
        status,
        category,
        author,
        search,
        sort = "-createdAt",
      } = req.body;

      const filter = {};

      // Reporters can only see their own articles
      if (req.user.role === "reporter") {
        filter.author = req.user._id;
      } else {
        if (author) filter.author = author;
      }

      if (status) filter.status = status;
      if (category) filter.category = category;
      if (search) {
        filter.$or = [
          { title: { $regex: search, $options: "i" } },
          { excerpt: { $regex: search, $options: "i" } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Article.countDocuments(filter);
      const alldata = await Article.find(filter)
        .populate("category", "name slug")
        .populate("author", "name avatar")
        .select("-content")
        .sort(sort)
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Articles fetched successfully",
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

  // ✅ CREATE ARTICLE
  apiRouter.post("/admin/create-article", protect, async (req, res) => {
    try {
      const {
        title,
        content,
        excerpt,
        category,
        status = "draft",
        tags,
        featuredImage,
        imageCaption,
        imageAlt,
        isFeatured,
        isBreaking,
        metaTitle,
        metaDesc,
        canonical,
      } = req.body;

      if (!title || !content || !category) {
        return res.status(400).json({ message: "title, content, and category are required." });
      }

      // Reporters cannot publish directly
      if (req.user.role === "reporter" && status === "published") {
        return res.status(403).json({ message: "Reporters cannot publish articles directly. Submit for review." });
      }

      // Only editors and super_admin can publish
      if (status === "published" && !["editor", "super_admin"].includes(req.user.role)) {
        return res.status(403).json({ message: "Only editors or super admins can publish articles." });
      }

      // ✅ Auto-generate unique slug (SRS 8.1)
      const baseSlug = generateSlug(title);
      const slug = await ensureUniqueSlug(baseSlug);

      const publishedAt = status === "published" ? new Date() : null;

      const data = await Article.create({
        title,
        slug,
        content,
        excerpt,
        category,
        author: req.user._id,
        status,
        tags: tags || [],
        featuredImage,
        imageCaption,
        imageAlt,
        isFeatured: isFeatured || false,
        isBreaking: isBreaking || false,
        publishedAt,
        metaTitle,
        metaDesc,
        canonical,
      });

      await data.populate([
        { path: "category", select: "name slug" },
        { path: "author", select: "name avatar" },
      ]);

      res.status(201).json({
        message: "Article created successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE ARTICLE BY ID (admin — any status)
  apiRouter.post("/admin/get-article", protect, async (req, res) => {
    try {
      const { articleId } = req.body;

      if (!articleId) {
        return res.status(400).json({ message: "articleId is required." });
      }

      const data = await Article.findById(articleId)
        .populate("category", "name slug color")
        .populate("author", "name avatar");

      if (!data) {
        return res.status(404).json({ message: "Article not found." });
      }

      // Reporters can only view their own articles
      if (req.user.role === "reporter" && data.author._id.toString() !== req.user._id.toString()) {
        return res.status(403).json({ message: "Access denied." });
      }

      res.status(200).json({
        message: "Article fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE ARTICLE
  apiRouter.post("/admin/update-article", protect, async (req, res) => {
    try {
      const {
        articleId,
        title,
        content,
        excerpt,
        category,
        status,
        tags,
        featuredImage,
        imageCaption,
        imageAlt,
        metaTitle,
        metaDesc,
        canonical,
      } = req.body;

      if (!articleId) {
        return res.status(400).json({ message: "articleId is required." });
      }

      const article = await Article.findById(articleId);
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      // Reporters can only edit their own articles
      if (req.user.role === "reporter" && article.author.toString() !== req.user._id.toString()) {
        return res.status(403).json({ message: "You can only edit your own articles." });
      }

      // Reporters cannot publish
      if (req.user.role === "reporter" && status === "published") {
        return res.status(403).json({ message: "Reporters cannot publish articles directly." });
      }

      // Build update object
      const updateFields = {};
      if (title !== undefined) {
        updateFields.title = title;
        // Only update slug if never published (SRS 8.1 — slug never changes after first publish)
        if (article.status !== "published" && !article.publishedAt) {
          const baseSlug = generateSlug(title);
          updateFields.slug = await ensureUniqueSlug(baseSlug, articleId);
        }
      }
      if (content !== undefined) updateFields.content = content;
      if (excerpt !== undefined) updateFields.excerpt = excerpt;
      if (category !== undefined) updateFields.category = category;
      if (tags !== undefined) updateFields.tags = tags;
      if (featuredImage !== undefined) updateFields.featuredImage = featuredImage;
      if (imageCaption !== undefined) updateFields.imageCaption = imageCaption;
      if (imageAlt !== undefined) updateFields.imageAlt = imageAlt;
      if (metaTitle !== undefined) updateFields.metaTitle = metaTitle;
      if (metaDesc !== undefined) updateFields.metaDesc = metaDesc;
      if (canonical !== undefined) updateFields.canonical = canonical;
      if (status !== undefined) {
        updateFields.status = status;
        // Set publishedAt when first published
        if (status === "published" && !article.publishedAt) {
          updateFields.publishedAt = new Date();
        }
      }

      // Recalculate readTime if content changed
      if (content) {
        const wordCount = content.trim().split(/\s+/).length;
        updateFields.readTime = Math.ceil(wordCount / 200);
      }

      const data = await Article.findByIdAndUpdate(articleId, updateFields, {
        new: true,
        runValidators: true,
      })
        .populate("category", "name slug")
        .populate("author", "name avatar");

      res.status(200).json({
        message: "Article updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE ARTICLE STATUS (quick status change)
  apiRouter.post("/admin/update-article-status", protect, async (req, res) => {
    try {
      const { articleId, status } = req.body;

      if (!articleId || !status) {
        return res.status(400).json({ message: "articleId and status are required." });
      }

      const validStatuses = ["draft", "review", "published", "archived"];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: `status must be one of: ${validStatuses.join(", ")}` });
      }

      // Role-based workflow (SRS 8.3)
      if (status === "published" && !["editor", "super_admin"].includes(req.user.role)) {
        return res.status(403).json({ message: "Only editors or super admins can publish articles." });
      }

      const article = await Article.findById(articleId);
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      const updateFields = { status };
      if (status === "published" && !article.publishedAt) {
        updateFields.publishedAt = new Date();
      }

      const data = await Article.findByIdAndUpdate(articleId, updateFields, { new: true })
        .populate("category", "name slug")
        .populate("author", "name avatar");

      res.status(200).json({
        message: `Article status updated to '${status}'.`,
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TOGGLE FEATURED (super_admin only)
  apiRouter.post("/admin/toggle-featured-article", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { articleId } = req.body;

      if (!articleId) {
        return res.status(400).json({ message: "articleId is required." });
      }

      const article = await Article.findById(articleId);
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      const data = await Article.findByIdAndUpdate(
        articleId,
        { isFeatured: !article.isFeatured },
        { new: true }
      );

      res.status(200).json({
        message: `Article ${data.isFeatured ? "marked as featured" : "removed from featured"}.`,
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE ARTICLE (super_admin only)
  apiRouter.post("/admin/delete-article", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { articleId } = req.body;

      if (!articleId) {
        return res.status(400).json({ message: "articleId is required." });
      }

      const deletedArticle = await Article.findByIdAndDelete(articleId);

      if (!deletedArticle) {
        return res.status(404).json({ message: "Article not found." });
      }

      res.status(200).json({
        message: "Article deleted successfully.",
        deletedArticle,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};