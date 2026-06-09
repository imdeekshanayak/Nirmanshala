const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Advertisement = require("../models/advertisement.model");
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
  // PUBLIC AD ENDPOINTS (Section 5.3 of SRS)
  // ============================================================

  // ✅ GET ACTIVE ADS BY PLACEMENT
  // Returns ads that are: isActive=true, status=active, within campaign date range
  apiRouter.post("/get-ads-by-placement", async (req, res) => {
    try {
      const { placement } = req.body;

      const validPlacements = ["homepage_hero", "article_sidebar", "category_top", "email_footer"];
      if (!placement || !validPlacements.includes(placement)) {
        return res.status(400).json({
          message: `placement is required. Must be one of: ${validPlacements.join(", ")}`,
        });
      }

      const now = new Date();
      const alldata = await Advertisement.find({
        placement,
        isActive: true,
        status: "active",
        startDate: { $lte: now },
        endDate: { $gte: now },
      }).sort({ createdAt: -1 });

      res.status(200).json({
        message: "Ads fetched successfully",
        alldata,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TRACK IMPRESSION (increment view counter)
  apiRouter.post("/track-ad-impression", async (req, res) => {
    try {
      const { adId } = req.body;

      if (!adId) {
        return res.status(400).json({ message: "adId is required." });
      }

      const data = await Advertisement.findByIdAndUpdate(
        adId,
        { $inc: { views: 1 } },
        { new: true }
      );

      if (!data) {
        return res.status(404).json({ message: "Ad not found." });
      }

      res.status(200).json({
        message: "Impression tracked.",
        data: { views: data.views },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TRACK CLICK (increment click counter)
  apiRouter.post("/track-ad-click", async (req, res) => {
    try {
      const { adId } = req.body;

      if (!adId) {
        return res.status(400).json({ message: "adId is required." });
      }

      const data = await Advertisement.findByIdAndUpdate(
        adId,
        { $inc: { clicks: 1 } },
        { new: true }
      );

      if (!data) {
        return res.status(404).json({ message: "Ad not found." });
      }

      res.status(200).json({
        message: "Click tracked.",
        data: { clicks: data.clicks },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN AD ENDPOINTS (Section 6.3 of SRS)
  // super_admin only
  // ============================================================

  // ✅ GET ALL ADS (with stats)
  apiRouter.post("/admin/get-all-ads", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { placement, status, page = 1, limit = 20, search } = req.body;

      const filter = {};
      if (placement) filter.placement = placement;
      if (status) filter.status = status;
      if (search) {
        filter.$or = [
          { label: { $regex: search, $options: "i" } },
          { advertiser: { $regex: search, $options: "i" } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Advertisement.countDocuments(filter);
      const alldata = await Advertisement.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      // ✅ Attach CTR to each ad
      const withCTR = alldata.map((ad) => {
        const ctr = ad.views > 0 ? ((ad.clicks / ad.views) * 100).toFixed(2) : "0.00";
        return { ...ad.toObject(), ctr: `${ctr}%` };
      });

      res.status(200).json({
        message: "Ads fetched successfully",
        alldata: withCTR,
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

  // ✅ CREATE AD SLOT
  apiRouter.post("/admin/create-ad", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { label, placement, advertiser, imageUrl, linkUrl, startDate, endDate, isActive } = req.body;

      if (!label || !placement || !advertiser || !imageUrl || !linkUrl || !startDate || !endDate) {
        return res.status(400).json({
          message: "label, placement, advertiser, imageUrl, linkUrl, startDate, and endDate are required.",
        });
      }

      if (new Date(startDate) >= new Date(endDate)) {
        return res.status(400).json({ message: "startDate must be before endDate." });
      }

      const data = await Advertisement.create({
        label: label.trim(),
        placement,
        advertiser: advertiser.trim(),
        imageUrl,
        linkUrl,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        isActive: isActive !== undefined ? isActive : true,
        status: "active",
      });

      res.status(201).json({
        message: "Ad created successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SINGLE AD BY ID (admin)
  apiRouter.post("/admin/get-ad", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { adId } = req.body;

      if (!adId) {
        return res.status(400).json({ message: "adId is required." });
      }

      const ad = await Advertisement.findById(adId);
      if (!ad) {
        return res.status(404).json({ message: "Ad not found." });
      }

      const ctr = ad.views > 0 ? ((ad.clicks / ad.views) * 100).toFixed(2) : "0.00";

      res.status(200).json({
        message: "Ad fetched successfully",
        data: { ...ad.toObject(), ctr: `${ctr}%` },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE AD
  apiRouter.post("/admin/update-ad", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { adId, label, placement, advertiser, imageUrl, linkUrl, startDate, endDate, isActive } = req.body;

      if (!adId) {
        return res.status(400).json({ message: "adId is required." });
      }

      const updateFields = {};
      if (label !== undefined) updateFields.label = label.trim();
      if (placement !== undefined) updateFields.placement = placement;
      if (advertiser !== undefined) updateFields.advertiser = advertiser.trim();
      if (imageUrl !== undefined) updateFields.imageUrl = imageUrl;
      if (linkUrl !== undefined) updateFields.linkUrl = linkUrl;
      if (startDate !== undefined) updateFields.startDate = new Date(startDate);
      if (endDate !== undefined) updateFields.endDate = new Date(endDate);
      if (isActive !== undefined) updateFields.isActive = isActive;

      const data = await Advertisement.findByIdAndUpdate(adId, updateFields, {
        new: true,
        runValidators: true,
      });

      if (!data) {
        return res.status(404).json({ message: "Ad not found." });
      }

      res.status(200).json({
        message: "Ad updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE AD STATUS (active / paused / expired)
  apiRouter.post("/admin/update-ad-status", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { adId, status } = req.body;

      if (!adId || !status) {
        return res.status(400).json({ message: "adId and status are required." });
      }

      const validStatuses = ["active", "paused", "expired"];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: `status must be one of: ${validStatuses.join(", ")}` });
      }

      const data = await Advertisement.findByIdAndUpdate(
        adId,
        { status },
        { new: true }
      );

      if (!data) {
        return res.status(404).json({ message: "Ad not found." });
      }

      res.status(200).json({
        message: `Ad status updated to '${status}'.`,
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE AD
  apiRouter.post("/admin/delete-ad", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { adId } = req.body;

      if (!adId) {
        return res.status(400).json({ message: "adId is required." });
      }

      const deletedAd = await Advertisement.findByIdAndDelete(adId);

      if (!deletedAd) {
        return res.status(404).json({ message: "Ad not found." });
      }

      res.status(200).json({
        message: "Ad deleted successfully.",
        deletedAd,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ EXPIRE ADS CRON HELPER — called by a scheduled job (or manually)
  // Marks all ads where endDate < now as expired
  apiRouter.post("/admin/expire-ads", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const result = await Advertisement.updateMany(
        { endDate: { $lt: new Date() }, status: { $ne: "expired" } },
        { status: "expired", isActive: false }
      );

      res.status(200).json({
        message: `${result.modifiedCount} ad(s) marked as expired.`,
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};