const mongoose = require("mongoose");

const advertisementSchema = new mongoose.Schema(
  {
    label: {
      type: String,
      required: true,
      trim: true, // Internal label e.g. "Hero Banner — Homepage"
    },
    placement: {
      type: String,
      required: true,
      enum: ["homepage_hero", "article_sidebar", "category_top", "email_footer"],
    },
    advertiser: {
      type: String,
      required: true,
      trim: true, // Advertiser / client name
    },
    imageUrl: {
      type: String,
      required: true, // Banner image CDN URL (Cloudinary)
    },
    linkUrl: {
      type: String,
      required: true, // Destination URL on click
    },
    startDate: {
      type: Date,
      required: true, // Campaign start date
    },
    endDate: {
      type: Date,
      required: true, // Campaign end date
    },
    status: {
      type: String,
      required: true,
      enum: ["active", "paused", "expired"],
      default: "active",
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true, // Toggle on/off without deleting
    },

    // ✅ Tracking counters (SRS section 8.6)
    views: {
      type: Number,
      default: 0, // Impression counter
    },
    clicks: {
      type: Number,
      default: 0, // Click counter
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Indexes (SRS section 13)
advertisementSchema.index({ placement: 1, status: 1 });
advertisementSchema.index({ endDate: 1 }); // For cron expiry job

const Advertisement = mongoose.model("Advertisement", advertisementSchema);
module.exports = Advertisement;