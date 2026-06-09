const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Media = require("../models/media.model");
const User = require("../models/user.model");
const { upload, cloudinary } = require("../middleware/cloudinaryUpload");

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

// ✅ Determine media type from MIME type
const getTypeFromMime = (mimeType) => {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.startsWith("video/")) return "video";
  return "document";
};

module.exports = function (app) {

  // ============================================================
  // ADMIN MEDIA ENDPOINTS (Section 6.4 of SRS)
  // All routes: editor+ access
  // ============================================================

  // ✅ UPLOAD FILE(S) — multipart/form-data, field name: "files" (max 10)
  apiRouter.post(
    "/admin/upload-media",
    protect,
    upload.array("files", 10),
    async (req, res) => {
      try {
        if (!req.files || req.files.length === 0) {
          return res.status(400).json({ message: "At least one file is required." });
        }

        // Save each uploaded file to the media collection
        const mediaRecords = req.files.map((file) => ({
          filename: file.originalname,
          url: file.path,           // Cloudinary secure URL
          publicId: file.filename,  // Cloudinary public_id
          type: getTypeFromMime(file.mimetype),
          mimeType: file.mimetype,
          size: file.size,
          width: file.width || null,
          height: file.height || null,
          alt: null,
          uploadedBy: req.user._id,
        }));

        const data = await Media.insertMany(mediaRecords);

        res.status(201).json({
          message: `${data.length} file(s) uploaded successfully.`,
          data,
        });

      } catch (error) {
        res.status(500).json({ message: error.message });
      }
    }
  );

  // ✅ UPLOAD SINGLE FILE — multipart/form-data, field name: "file"
  apiRouter.post(
    "/admin/upload-single-media",
    protect,
    upload.single("file"),
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ message: "A file is required." });
        }

        const { alt } = req.body;

        const data = await Media.create({
          filename: req.file.originalname,
          url: req.file.path,
          publicId: req.file.filename,
          type: getTypeFromMime(req.file.mimetype),
          mimeType: req.file.mimetype,
          size: req.file.size,
          width: req.file.width || null,
          height: req.file.height || null,
          alt: alt || null,
          uploadedBy: req.user._id,
        });

        res.status(201).json({
          message: "File uploaded successfully.",
          data,
        });

      } catch (error) {
        res.status(500).json({ message: error.message });
      }
    }
  );

  // ✅ GET ALL MEDIA (with type filter, search, pagination)
  apiRouter.post("/admin/get-all-media", protect, async (req, res) => {
    try {
      const { page = 1, limit = 20, type, search, uploadedBy } = req.body;

      const filter = {};
      if (type) filter.type = type;
      if (uploadedBy) filter.uploadedBy = uploadedBy;
      if (search) {
        filter.filename = { $regex: search, $options: "i" };
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Media.countDocuments(filter);
      const alldata = await Media.find(filter)
        .populate("uploadedBy", "name avatar")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Media fetched successfully",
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

  // ✅ GET SINGLE MEDIA BY ID
  apiRouter.post("/admin/get-media", protect, async (req, res) => {
    try {
      const { mediaId } = req.body;

      if (!mediaId) {
        return res.status(400).json({ message: "mediaId is required." });
      }

      const data = await Media.findById(mediaId).populate("uploadedBy", "name avatar");

      if (!data) {
        return res.status(404).json({ message: "Media not found." });
      }

      res.status(200).json({
        message: "Media fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE MEDIA ALT TEXT
  apiRouter.post("/admin/update-media", protect, async (req, res) => {
    try {
      const { mediaId, alt, filename } = req.body;

      if (!mediaId) {
        return res.status(400).json({ message: "mediaId is required." });
      }

      const updateFields = {};
      if (alt !== undefined) updateFields.alt = alt;
      if (filename !== undefined) updateFields.filename = filename.trim();

      const data = await Media.findByIdAndUpdate(mediaId, updateFields, {
        new: true,
        runValidators: true,
      }).populate("uploadedBy", "name avatar");

      if (!data) {
        return res.status(404).json({ message: "Media not found." });
      }

      res.status(200).json({
        message: "Media updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE MEDIA (super_admin only — removes from Cloudinary + DB)
  apiRouter.post("/admin/delete-media", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { mediaId } = req.body;

      if (!mediaId) {
        return res.status(400).json({ message: "mediaId is required." });
      }

      const media = await Media.findById(mediaId);
      if (!media) {
        return res.status(404).json({ message: "Media not found." });
      }

      // ✅ Delete from Cloudinary if publicId exists
      if (media.publicId) {
        try {
          const resourceType = media.type === "video" ? "video" : "image";
          await cloudinary.uploader.destroy(media.publicId, { resource_type: resourceType });
        } catch (cloudErr) {
          // Log but don't fail — still delete from DB
          console.error("Cloudinary delete error:", cloudErr.message);
        }
      }

      const deletedMedia = await Media.findByIdAndDelete(mediaId);

      res.status(200).json({
        message: "Media deleted successfully.",
        deletedMedia,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ BULK DELETE MEDIA (super_admin only)
  apiRouter.post("/admin/bulk-delete-media", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { mediaIds } = req.body;

      if (!mediaIds || !Array.isArray(mediaIds) || mediaIds.length === 0) {
        return res.status(400).json({ message: "mediaIds (array) is required." });
      }

      const mediaFiles = await Media.find({ _id: { $in: mediaIds } });

      // ✅ Delete from Cloudinary
      const cloudinaryErrors = [];
      await Promise.all(
        mediaFiles.map(async (media) => {
          if (media.publicId) {
            try {
              const resourceType = media.type === "video" ? "video" : "image";
              await cloudinary.uploader.destroy(media.publicId, { resource_type: resourceType });
            } catch (cloudErr) {
              cloudinaryErrors.push(media.publicId);
            }
          }
        })
      );

      await Media.deleteMany({ _id: { $in: mediaIds } });

      res.status(200).json({
        message: `${mediaFiles.length} file(s) deleted successfully.`,
        ...(cloudinaryErrors.length > 0 && {
          warning: `Could not remove ${cloudinaryErrors.length} file(s) from Cloudinary storage.`,
        }),
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};