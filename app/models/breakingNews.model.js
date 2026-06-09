const mongoose = require("mongoose");

const breakingNewsSchema = new mongoose.Schema(
  {
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120, // Keep ticker text concise (SRS 4.9)
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true, // Hide from site if false
    },
    sortOrder: {
      type: Number,
      default: 0, // Display order in ticker — lower = shown first
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Index for fast public ticker fetch
breakingNewsSchema.index({ isActive: 1, sortOrder: 1 });

const BreakingNews = mongoose.model("BreakingNews", breakingNewsSchema);
module.exports = BreakingNews;