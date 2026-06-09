const mongoose = require("mongoose");

const mediaSchema = new mongoose.Schema(
  {
    filename: {
      type: String,
      required: true, // Original file name at upload
    },
    url: {
      type: String,
      required: true, // Full CDN URL (Cloudinary or local)
    },
    publicId: {
      type: String,
      default: null, // Cloudinary public_id — used for deletion
    },
    type: {
      type: String,
      required: true,
      enum: ["image", "pdf", "document", "video"],
    },
    mimeType: {
      type: String,
      required: true, // e.g. image/jpeg, application/pdf
    },
    size: {
      type: Number,
      required: true, // File size in bytes
    },
    width: {
      type: Number,
      default: null, // Image width in px (images only)
    },
    height: {
      type: Number,
      default: null, // Image height in px (images only)
    },
    alt: {
      type: String,
      default: null, // Default alt text for accessibility
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Indexes
mediaSchema.index({ type: 1, createdAt: -1 });
mediaSchema.index({ uploadedBy: 1 });

const Media = mongoose.model("Media", mediaSchema);
module.exports = Media;