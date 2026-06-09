const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const BreakingNews = require("../models/breakingNews.model");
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

module.exports = function (app) {

  // ============================================================
  // PUBLIC BREAKING NEWS ENDPOINTS (Section 5.6 of SRS)
  // ============================================================

  // ✅ GET ALL ACTIVE BREAKING NEWS (sorted by sortOrder)
  apiRouter.post("/get-breaking-news", async (req, res) => {
    try {
      const alldata = await BreakingNews.find({ isActive: true })
        .sort({ sortOrder: 1, createdAt: -1 });

      res.status(200).json({
        message: "Breaking news fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN BREAKING NEWS ENDPOINTS (Section 6.8 of SRS)
  // editor+ access
  // ============================================================

  // ✅ GET ALL BREAKING NEWS (admin — includes inactive)
  apiRouter.post("/admin/get-all-breaking-news", protect, async (req, res) => {
    try {
      const alldata = await BreakingNews.find().sort({ sortOrder: 1, createdAt: -1 });

      res.status(200).json({
        message: "Breaking news fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ CREATE BREAKING NEWS ITEM
  apiRouter.post("/admin/create-breaking-news", protect, async (req, res) => {
    try {
      const { text, isActive, sortOrder } = req.body;

      if (!text || text.trim() === "") {
        return res.status(400).json({ message: "text is required." });
      }

      if (text.length > 120) {
        return res.status(400).json({ message: "text cannot exceed 120 characters." });
      }

      const data = await BreakingNews.create({
        text: text.trim(),
        isActive: isActive !== undefined ? isActive : true,
        sortOrder: sortOrder !== undefined ? sortOrder : 0,
      });

      res.status(201).json({
        message: "Breaking news item created successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE BREAKING NEWS ITEM (admin)
  apiRouter.post("/admin/get-breaking-news-item", protect, async (req, res) => {
    try {
      const { itemId } = req.body;

      if (!itemId) {
        return res.status(400).json({ message: "itemId is required." });
      }

      const data = await BreakingNews.findById(itemId);
      if (!data) {
        return res.status(404).json({ message: "Breaking news item not found." });
      }

      res.status(200).json({
        message: "Breaking news item fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE BREAKING NEWS ITEM (text, isActive, sortOrder)
  apiRouter.post("/admin/update-breaking-news", protect, async (req, res) => {
    try {
      const { itemId, text, isActive, sortOrder } = req.body;

      if (!itemId) {
        return res.status(400).json({ message: "itemId is required." });
      }

      if (text && text.length > 120) {
        return res.status(400).json({ message: "text cannot exceed 120 characters." });
      }

      const updateFields = {};
      if (text !== undefined) updateFields.text = text.trim();
      if (isActive !== undefined) updateFields.isActive = isActive;
      if (sortOrder !== undefined) updateFields.sortOrder = sortOrder;

      const data = await BreakingNews.findByIdAndUpdate(itemId, updateFields, {
        new: true,
        runValidators: true,
      });

      if (!data) {
        return res.status(404).json({ message: "Breaking news item not found." });
      }

      res.status(200).json({
        message: "Breaking news item updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TOGGLE BREAKING NEWS ITEM (active / inactive)
  apiRouter.post("/admin/toggle-breaking-news", protect, async (req, res) => {
    try {
      const { itemId } = req.body;

      if (!itemId) {
        return res.status(400).json({ message: "itemId is required." });
      }

      const item = await BreakingNews.findById(itemId);
      if (!item) {
        return res.status(404).json({ message: "Breaking news item not found." });
      }

      const data = await BreakingNews.findByIdAndUpdate(
        itemId,
        { isActive: !item.isActive },
        { new: true }
      );

      res.status(200).json({
        message: `Breaking news item ${data.isActive ? "activated" : "deactivated"}.`,
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ REORDER BREAKING NEWS ITEMS
  // Body: { order: ["id1", "id2", "id3"] } — sets sortOrder by array position
  apiRouter.post("/admin/reorder-breaking-news", protect, async (req, res) => {
    try {
      const { order } = req.body;

      if (!order || !Array.isArray(order) || order.length === 0) {
        return res.status(400).json({ message: "order (array of item IDs) is required." });
      }

      const bulkOps = order.map((id, index) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: { sortOrder: index } },
        },
      }));

      await BreakingNews.bulkWrite(bulkOps);

      const alldata = await BreakingNews.find().sort({ sortOrder: 1 });

      res.status(200).json({
        message: "Breaking news items reordered successfully.",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE BREAKING NEWS ITEM
  apiRouter.post("/admin/delete-breaking-news", protect, async (req, res) => {
    try {
      const { itemId } = req.body;

      if (!itemId) {
        return res.status(400).json({ message: "itemId is required." });
      }

      const deletedItem = await BreakingNews.findByIdAndDelete(itemId);

      if (!deletedItem) {
        return res.status(404).json({ message: "Breaking news item not found." });
      }

      res.status(200).json({
        message: "Breaking news item deleted successfully.",
        deletedItem,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};