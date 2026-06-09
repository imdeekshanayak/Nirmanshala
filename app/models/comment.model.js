const mongoose = require("mongoose");

const commentSchema = new mongoose.Schema(
  {
    article: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Article",
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true, // Commenter's display name
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true, // Not shown publicly — admin only
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      required: true,
      enum: ["pending", "approved", "spam", "deleted"],
      default: "pending", // All new comments start as pending
    },
    ipAddress: {
      type: String,
      default: null, // Stored for spam/abuse prevention — admin only
    },
    userAgent: {
      type: String,
      default: null, // Browser user-agent string — admin only
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Compound index for fetching approved comments per article (SRS section 13)
commentSchema.index({ article: 1, status: 1 });

const Comment = mongoose.model("Comment", commentSchema);
module.exports = Comment;