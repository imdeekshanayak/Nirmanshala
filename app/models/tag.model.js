const mongoose = require("mongoose");

const tagSchema = new mongoose.Schema(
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
    count: {
      type: Number,
      default: 0, // Denormalised article count — updated on article save/delete
    },
  },
  {
    timestamps: true, // ✅ adds createdAt
  }
);

const Tag = mongoose.model("Tag", tagSchema);
module.exports = Tag;