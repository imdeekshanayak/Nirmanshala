const mongoose = require("mongoose");

const subscriberSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: null, // Optional at signup
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    plan: {
      type: String,
      required: true,
      enum: ["free", "premium"],
      default: "free",
    },
    status: {
      type: String,
      required: true,
      enum: ["active", "inactive", "bounced"],
      default: "active",
    },

    // ✅ Double opt-in fields (SRS 8.5)
    confirmToken: {
      type: String,
      default: null, // Cleared after confirmation
    },
    isConfirmed: {
      type: Boolean,
      required: true,
      default: false, // True only after email confirmation
    },
    confirmedAt: {
      type: Date,
      default: null,
    },

    // ✅ One-click unsubscribe (SRS 8.5)
    unsubscribeToken: {
      type: String,
      required: true,
      unique: true,
    },

    source: {
      type: String,
      default: null, // Where they signed up: homepage | popup | article
      enum: ["homepage", "popup", "article", null],
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Indexes (SRS section 13)
// Note: email and unsubscribeToken unique indexes are auto-created by unique:true in schema fields
subscriberSchema.index({ isConfirmed: 1, status: 1 });

const Subscriber = mongoose.model("Subscriber", subscriberSchema);
module.exports = Subscriber;