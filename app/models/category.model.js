const mongoose = require("mongoose");

const categorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: null,
      trim: true,
    },
    color: {
      type: String,
      default: null, // Hex accent color e.g. #1D4ED8
    },
    icon: {
      type: String,
      default: null, // Emoji or icon identifier
    },
    sortOrder: {
      type: Number,
      default: 0, // Manual sort order for nav display
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Compound index for nav display queries (SRS section 13)
categorySchema.index({ isActive: 1, sortOrder: 1 });

const Category = mongoose.model("Category", categorySchema);
module.exports = Category;