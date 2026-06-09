const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");

const Article = require("../models/article.model");
const Subscriber = require("../models/subscriber.model");
const Comment = require("../models/comment.model");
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

module.exports = function (app) {

  // ============================================================
  // ADMIN ANALYTICS ENDPOINTS (Section 6.9 of SRS)
  // All routes: any logged-in admin
  // ============================================================

  // ✅ OVERVIEW STATS — dashboard top cards
  // Returns: total articles, total views, total subscribers, pending comments, pending articles
  apiRouter.post("/admin/analytics/overview", protect, async (req, res) => {
    try {
      const [
        totalArticles,
        publishedArticles,
        draftArticles,
        pendingReviewArticles,
        totalSubscribers,
        confirmedSubscribers,
        pendingComments,
        totalUsers,
        totalViewsAgg,
      ] = await Promise.all([
        Article.countDocuments(),
        Article.countDocuments({ status: "published" }),
        Article.countDocuments({ status: "draft" }),
        Article.countDocuments({ status: "review" }),
        Subscriber.countDocuments(),
        Subscriber.countDocuments({ isConfirmed: true, status: "active" }),
        Comment.countDocuments({ status: "pending" }),
        User.countDocuments({ isActive: true }),
        Article.aggregate([
          { $group: { _id: null, totalViews: { $sum: "$views" } } },
        ]),
      ]);

      const totalViews = totalViewsAgg.length > 0 ? totalViewsAgg[0].totalViews : 0;

      res.status(200).json({
        message: "Overview stats fetched successfully",
        data: {
          articles: {
            total: totalArticles,
            published: publishedArticles,
            draft: draftArticles,
            pendingReview: pendingReviewArticles,
          },
          subscribers: {
            total: totalSubscribers,
            confirmed: confirmedSubscribers,
          },
          comments: {
            pending: pendingComments,
          },
          users: {
            total: totalUsers,
          },
          views: {
            total: totalViews,
          },
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TOP ARTICLES BY VIEWS
  // Body: { days: 30, limit: 10 }
  // Returns top N articles by views within the lookback window
  apiRouter.post("/admin/analytics/top-articles", protect, async (req, res) => {
    try {
      const { days = 30, limit = 10 } = req.body;

      const since = new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000);

      const alldata = await Article.find({
        status: "published",
        publishedAt: { $gte: since },
      })
        .populate("category", "name slug color")
        .populate("author", "name avatar")
        .select("title slug views publishedAt readTime featuredImage category author")
        .sort({ views: -1 })
        .limit(Number(limit));

      res.status(200).json({
        message: "Top articles fetched successfully",
        data: {
          days: Number(days),
          alldata,
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ TRAFFIC TIME-SERIES — monthly article views
  // Body: { months: 12 }
  // Returns: array of { month, year, totalViews, articleCount } for the last N months
  apiRouter.post("/admin/analytics/traffic", protect, async (req, res) => {
    try {
      const { months = 12 } = req.body;

      const since = new Date();
      since.setMonth(since.getMonth() - Number(months));
      since.setDate(1);
      since.setHours(0, 0, 0, 0);

      const result = await Article.aggregate([
        {
          $match: {
            status: "published",
            publishedAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$publishedAt" },
              month: { $month: "$publishedAt" },
            },
            totalViews: { $sum: "$views" },
            articleCount: { $sum: 1 },
          },
        },
        {
          $sort: { "_id.year": 1, "_id.month": 1 },
        },
        {
          $project: {
            _id: 0,
            year: "$_id.year",
            month: "$_id.month",
            totalViews: 1,
            articleCount: 1,
          },
        },
      ]);

      // ✅ Fill in months with zero data so the chart has no gaps
      const filled = [];
      const now = new Date();
      for (let i = Number(months) - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const year = d.getFullYear();
        const month = d.getMonth() + 1;
        const found = result.find((r) => r.year === year && r.month === month);
        filled.push({
          year,
          month,
          label: d.toLocaleString("default", { month: "short", year: "numeric" }),
          totalViews: found ? found.totalViews : 0,
          articleCount: found ? found.articleCount : 0,
        });
      }

      res.status(200).json({
        message: "Traffic data fetched successfully",
        data: {
          months: Number(months),
          timeSeries: filled,
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ SUBSCRIBER GROWTH — daily sign-ups over last N days
  // Body: { days: 30 }
  // Returns: array of { date, newSubscribers, cumulative }
  apiRouter.post("/admin/analytics/subscriber-growth", protect, async (req, res) => {
    try {
      const { days = 30 } = req.body;

      const since = new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000);
      since.setHours(0, 0, 0, 0);

      const result = await Subscriber.aggregate([
        {
          $match: {
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
              day: { $dayOfMonth: "$createdAt" },
            },
            newSubscribers: { $sum: 1 },
          },
        },
        {
          $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 },
        },
        {
          $project: {
            _id: 0,
            year: "$_id.year",
            month: "$_id.month",
            day: "$_id.day",
            newSubscribers: 1,
          },
        },
      ]);

      // ✅ Fill in all days with zero data + calculate running cumulative total
      const totalBefore = await Subscriber.countDocuments({ createdAt: { $lt: since } });

      const filled = [];
      let cumulative = totalBefore;

      for (let i = Number(days) - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
        const year = d.getFullYear();
        const month = d.getMonth() + 1;
        const day = d.getDate();
        const found = result.find((r) => r.year === year && r.month === month && r.day === day);
        const newSubs = found ? found.newSubscribers : 0;
        cumulative += newSubs;
        filled.push({
          date: d.toISOString().split("T")[0], // YYYY-MM-DD
          newSubscribers: newSubs,
          cumulative,
        });
      }

      res.status(200).json({
        message: "Subscriber growth data fetched successfully",
        data: {
          days: Number(days),
          timeSeries: filled,
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ ARTICLES BY CATEGORY — breakdown of published article counts per category
  apiRouter.post("/admin/analytics/articles-by-category", protect, async (req, res) => {
    try {
      const result = await Article.aggregate([
        { $match: { status: "published" } },
        {
          $group: {
            _id: "$category",
            count: { $sum: 1 },
            totalViews: { $sum: "$views" },
          },
        },
        {
          $lookup: {
            from: "categories",
            localField: "_id",
            foreignField: "_id",
            as: "category",
          },
        },
        { $unwind: { path: "$category", preserveNullAndEmpty: true } },
        {
          $project: {
            _id: 0,
            categoryId: "$_id",
            categoryName: { $ifNull: ["$category.name", "Uncategorised"] },
            categorySlug: { $ifNull: ["$category.slug", ""] },
            categoryColor: { $ifNull: ["$category.color", null] },
            count: 1,
            totalViews: 1,
          },
        },
        { $sort: { count: -1 } },
      ]);

      res.status(200).json({
        message: "Articles by category fetched successfully",
        data: result,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ AUTHOR PERFORMANCE — article count + total views per author
  apiRouter.post("/admin/analytics/author-performance", protect, async (req, res) => {
    try {
      const { days = 30 } = req.body;

      const since = new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000);

      const result = await Article.aggregate([
        {
          $match: {
            status: "published",
            publishedAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: "$author",
            articleCount: { $sum: 1 },
            totalViews: { $sum: "$views" },
          },
        },
        {
          $lookup: {
            from: "users",
            localField: "_id",
            foreignField: "_id",
            as: "author",
          },
        },
        { $unwind: "$author" },
        {
          $project: {
            _id: 0,
            authorId: "$_id",
            authorName: "$author.name",
            authorAvatar: "$author.avatar",
            authorRole: "$author.role",
            articleCount: 1,
            totalViews: 1,
          },
        },
        { $sort: { totalViews: -1 } },
      ]);

      res.status(200).json({
        message: "Author performance fetched successfully",
        data: {
          days: Number(days),
          authors: result,
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};