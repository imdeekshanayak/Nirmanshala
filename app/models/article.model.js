const mongoose = require("mongoose");

const articleSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    excerpt: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
    content: {
      type: String,
      required: true, // Full article body — Markdown or HTML
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: ["draft", "review", "published", "archived"],
      default: "draft",
    },
    tags: {
      type: [String],
      default: [], // e.g. ['agriculture', 'subsidy']
    },

    // ✅ Featured Image
    featuredImage: {
      type: String,
      default: null, // Cloudinary URL
    },
    imageCaption: {
      type: String,
      default: null,
    },
    imageAlt: {
      type: String,
      default: null,
    },

    // ✅ Counters & Flags
    views: {
      type: Number,
      default: 0,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    isBreaking: {
      type: Boolean,
      default: false, // legacy flag — prefer breakingnews collection
    },

    // ✅ Publishing
    publishedAt: {
      type: Date,
      default: null, // Set automatically when status → published
    },

    // ✅ SEO
    metaTitle: {
      type: String,
      default: null, // Falls back to title if null
    },
    metaDesc: {
      type: String,
      default: null,
      maxlength: 160,
    },
    canonical: {
      type: String,
      default: null, // Canonical URL override
    },

    // ✅ Read Time (auto-calculated on save)
    readTime: {
      type: Number,
      default: null, // Minutes
    },
  },
  {
    timestamps: true, // ✅ adds createdAt & updatedAt
  }
);

// ✅ Indexes for fast queries (SRS section 13)
// Note: slug unique index is auto-created by unique:true in schema field
articleSchema.index({ status: 1, publishedAt: -1 });
articleSchema.index({ category: 1, status: 1 });
articleSchema.index({ tags: 1 });
articleSchema.index({ isFeatured: 1, status: 1 });

// ✅ Auto-calculate readTime before saving (SRS section 8.7)
articleSchema.pre("save", function (next) {
  if (this.isModified("content") && this.content) {
    const wordCount = this.content.trim().split(/\s+/).length;
    this.readTime = Math.ceil(wordCount / 200);
  }
  next();
});

const Article = mongoose.model("Article", articleSchema);
module.exports = Article;