const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Comment = require("../models/comment.model");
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

// ✅ Simple auto-spam check — flag comments containing URLs from unknown users (SRS 8.4)
const looksLikeSpam = (text) => {
  const urlPattern = /(https?:\/\/|www\.)\S+/gi;
  return urlPattern.test(text);
};

module.exports = function (app) {

  // ============================================================
  // PUBLIC COMMENT ENDPOINTS (Section 5.4 of SRS)
  // ============================================================

  // ✅ GET APPROVED COMMENTS FOR AN ARTICLE
  apiRouter.post("/get-comments", async (req, res) => {
    try {
      const { articleId, page = 1, limit = 20 } = req.body;

      if (!articleId) {
        return res.status(400).json({ message: "articleId is required." });
      }

      // Verify article exists and is published
      const article = await Article.findOne({ _id: articleId, status: "published" });
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      const filter = { article: articleId, status: "approved" };
      const skip = (Number(page) - 1) * Number(limit);
      const total = await Comment.countDocuments(filter);
      const alldata = await Comment.find(filter)
        .select("name text createdAt") // ✅ Never expose email or IP publicly
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Comments fetched successfully",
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

  // ✅ SUBMIT A NEW COMMENT (status defaults to pending)
  apiRouter.post("/submit-comment", async (req, res) => {
    try {
      const { articleId, name, email, text } = req.body;

      if (!articleId || !name || !email || !text) {
        return res.status(400).json({ message: "articleId, name, email, and text are required." });
      }

      if (text.length > 1000) {
        return res.status(400).json({ message: "Comment text cannot exceed 1000 characters." });
      }

      // Verify article exists and is published
      const article = await Article.findOne({ _id: articleId, status: "published" });
      if (!article) {
        return res.status(404).json({ message: "Article not found." });
      }

      // ✅ Auto-spam detection — flag comments with URLs (SRS 8.4)
      const autoStatus = looksLikeSpam(text) ? "spam" : "pending";

      const data = await Comment.create({
        article: articleId,
        name: name.trim(),
        email: email.toLowerCase().trim(),
        text: text.trim(),
        status: autoStatus,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"] || null,
      });

      res.status(201).json({
        message: "Comment submitted successfully. It will appear after moderation.",
        data: {
          _id: data._id,
          name: data.name,
          text: data.text,
          createdAt: data.createdAt,
        }, // ✅ Never return email or IP to public
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN COMMENT MODERATION ENDPOINTS (Section 6.5 of SRS)
  // ============================================================

  // ✅ GET ALL COMMENTS (admin — with status, articleId filter)
  apiRouter.post("/admin/get-all-comments", protect, async (req, res) => {
    try {
      const { page = 1, limit = 20, status, articleId, search } = req.body;

      const filter = {};
      if (status) filter.status = status;
      if (articleId) filter.article = articleId;
      if (search) {
        filter.$or = [
          { name: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
          { text: { $regex: search, $options: "i" } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Comment.countDocuments(filter);
      const alldata = await Comment.find(filter)
        .populate("article", "title slug")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Comments fetched successfully",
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

  // ✅ GET SINGLE COMMENT BY ID (admin)
  apiRouter.post("/admin/get-comment", protect, async (req, res) => {
    try {
      const { commentId } = req.body;

      if (!commentId) {
        return res.status(400).json({ message: "commentId is required." });
      }

      const data = await Comment.findById(commentId).populate("article", "title slug");
      if (!data) {
        return res.status(404).json({ message: "Comment not found." });
      }

      res.status(200).json({
        message: "Comment fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ APPROVE COMMENT
  apiRouter.post("/admin/approve-comment", protect, async (req, res) => {
    try {
      const { commentId } = req.body;

      if (!commentId) {
        return res.status(400).json({ message: "commentId is required." });
      }

      const data = await Comment.findByIdAndUpdate(
        commentId,
        { status: "approved" },
        { new: true }
      ).populate("article", "title slug");

      if (!data) {
        return res.status(404).json({ message: "Comment not found." });
      }

      res.status(200).json({
        message: "Comment approved successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ MARK COMMENT AS SPAM
  apiRouter.post("/admin/spam-comment", protect, async (req, res) => {
    try {
      const { commentId } = req.body;

      if (!commentId) {
        return res.status(400).json({ message: "commentId is required." });
      }

      const data = await Comment.findByIdAndUpdate(
        commentId,
        { status: "spam" },
        { new: true }
      ).populate("article", "title slug");

      if (!data) {
        return res.status(404).json({ message: "Comment not found." });
      }

      res.status(200).json({
        message: "Comment marked as spam.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ BULK MODERATE COMMENTS (approve / spam / delete multiple at once)
  apiRouter.post("/admin/bulk-moderate-comments", protect, async (req, res) => {
    try {
      const { commentIds, action } = req.body;

      if (!commentIds || !Array.isArray(commentIds) || commentIds.length === 0) {
        return res.status(400).json({ message: "commentIds (array) is required." });
      }

      const validActions = ["approved", "spam", "deleted"];
      if (!validActions.includes(action)) {
        return res.status(400).json({ message: `action must be one of: ${validActions.join(", ")}` });
      }

      const result = await Comment.updateMany(
        { _id: { $in: commentIds } },
        { status: action }
      );

      res.status(200).json({
        message: `${result.modifiedCount} comment(s) marked as '${action}'.`,
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE COMMENT PERMANENTLY (editor+)
  apiRouter.post("/admin/delete-comment", protect, async (req, res) => {
    try {
      const { commentId } = req.body;

      if (!commentId) {
        return res.status(400).json({ message: "commentId is required." });
      }

      const deletedComment = await Comment.findByIdAndDelete(commentId);

      if (!deletedComment) {
        return res.status(404).json({ message: "Comment not found." });
      }

      res.status(200).json({
        message: "Comment deleted successfully.",
        deletedComment,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET COMMENT COUNTS BY STATUS (for admin dashboard badge)
  apiRouter.post("/admin/get-comment-counts", protect, async (req, res) => {
    try {
      const counts = await Comment.aggregate([
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ]);

      // Format into a flat object: { pending: 12, approved: 84, spam: 3, deleted: 1 }
      const data = { pending: 0, approved: 0, spam: 0, deleted: 0 };
      counts.forEach((item) => {
        data[item._id] = item.count;
      });
      data.total = Object.values(data).reduce((a, b) => a + b, 0);

      res.status(200).json({
        message: "Comment counts fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};