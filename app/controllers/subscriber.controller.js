const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const Subscriber = require("../models/subscriber.model");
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

const restrictTo = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ message: `Access denied. Required role: ${roles.join(", ")}` });
  }
  next();
};

// ✅ Nodemailer transporter
const createTransporter = () =>
  nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

module.exports = function (app) {

  // ============================================================
  // PUBLIC SUBSCRIBER ENDPOINTS (Section 5.5 of SRS)
  // ============================================================

  // ✅ SUBSCRIBE — double opt-in (SRS 8.5)
  // Sends confirmation email; subscriber is inactive until confirmed
  apiRouter.post("/subscribe", async (req, res) => {
    try {
      const { email, name, source } = req.body;

      if (!email) {
        return res.status(400).json({ message: "email is required." });
      }

      // Check if already subscribed
      const existing = await Subscriber.findOne({ email });

      if (existing) {
        if (existing.isConfirmed) {
          return res.status(409).json({ message: "This email is already subscribed." });
        }

        // Re-send confirmation email if not yet confirmed
        const confirmToken = crypto.randomBytes(32).toString("hex");
        existing.confirmToken = confirmToken;
        await existing.save();

        const confirmUrl = `${process.env.SITE_URL}/subscribe/confirm/${confirmToken}`;
        try {
          const transporter = createTransporter();
          await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: existing.email,
            subject: "Confirm your Nirman Shala Times subscription",
            html: `
              <p>Hi${existing.name ? ` ${existing.name}` : ""},</p>
              <p>Please confirm your newsletter subscription by clicking the link below:</p>
              <p><a href="${confirmUrl}">${confirmUrl}</a></p>
              <p>If you didn't subscribe, you can safely ignore this email.</p>
            `,
          });
        } catch (_) { /* non-fatal */ }

        return res.status(200).json({
          message: "Confirmation email resent. Please check your inbox.",
          data: null,
        });
      }

      // New subscriber
      const confirmToken = crypto.randomBytes(32).toString("hex");
      const unsubscribeToken = crypto.randomBytes(32).toString("hex");

      const data = await Subscriber.create({
        email,
        name: name ? name.trim() : null,
        confirmToken,
        unsubscribeToken,
        source: source || null,
        isConfirmed: false,
        status: "active",
      });

      // Send confirmation email
      const confirmUrl = `${process.env.SITE_URL}/subscribe/confirm/${confirmToken}`;
      try {
        const transporter = createTransporter();
        await transporter.sendMail({
          from: process.env.EMAIL_FROM,
          to: data.email,
          subject: "Confirm your Nirman Shala Times subscription",
          html: `
            <p>Hi${data.name ? ` ${data.name}` : ""},</p>
            <p>Thank you for subscribing to Nirman Shala Times!</p>
            <p>Please confirm your email address by clicking the link below:</p>
            <p><a href="${confirmUrl}">${confirmUrl}</a></p>
            <p>This link does not expire.</p>
            <p>If you didn't subscribe, please ignore this email.</p>
          `,
        });
      } catch (_) { /* non-fatal */ }

      res.status(201).json({
        message: "Almost there! Please check your email to confirm your subscription.",
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ CONFIRM SUBSCRIPTION via token (GET link from email — handled as POST for consistency)
  apiRouter.post("/subscribe/confirm", async (req, res) => {
    try {
      const { token } = req.body;

      if (!token) {
        return res.status(400).json({ message: "Confirmation token is required." });
      }

      const subscriber = await Subscriber.findOne({ confirmToken: token });

      if (!subscriber) {
        return res.status(400).json({ message: "Invalid or expired confirmation token." });
      }

      if (subscriber.isConfirmed) {
        return res.status(200).json({ message: "Your subscription is already confirmed.", data: null });
      }

      subscriber.isConfirmed = true;
      subscriber.confirmedAt = new Date();
      subscriber.confirmToken = null; // Clear token after use
      await subscriber.save();

      // Send welcome email (best-effort)
      try {
        const unsubscribeUrl = `${process.env.SITE_URL}/unsubscribe/${subscriber.unsubscribeToken}`;
        const transporter = createTransporter();
        await transporter.sendMail({
          from: process.env.EMAIL_FROM,
          to: subscriber.email,
          subject: "Welcome to Nirman Shala Times Newsletter!",
          html: `
            <p>Hi${subscriber.name ? ` ${subscriber.name}` : ""},</p>
            <p>Your subscription is confirmed. You'll now receive the latest agriculture and development news from Nirman Shala Times.</p>
            <p>To unsubscribe at any time, click here: <a href="${unsubscribeUrl}">Unsubscribe</a></p>
          `,
        });
      } catch (_) { /* non-fatal */ }

      res.status(200).json({
        message: "Subscription confirmed! Welcome to Nirman Shala Times.",
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UNSUBSCRIBE via token (one-click — no login needed, SRS 8.5)
  apiRouter.post("/unsubscribe", async (req, res) => {
    try {
      const { token } = req.body;

      if (!token) {
        return res.status(400).json({ message: "Unsubscribe token is required." });
      }

      const subscriber = await Subscriber.findOne({ unsubscribeToken: token });

      if (!subscriber) {
        return res.status(400).json({ message: "Invalid unsubscribe token." });
      }

      subscriber.status = "inactive";
      subscriber.isConfirmed = false;
      await subscriber.save();

      res.status(200).json({
        message: "You have been unsubscribed successfully. Sorry to see you go!",
        data: null,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN SUBSCRIBER ENDPOINTS (Section 6.7 of SRS)
  // ============================================================

  // ✅ GET ALL SUBSCRIBERS
  apiRouter.post("/admin/get-all-subscribers", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { page = 1, limit = 20, plan, status, isConfirmed, search } = req.body;

      const filter = {};
      if (plan) filter.plan = plan;
      if (status) filter.status = status;
      if (isConfirmed !== undefined) filter.isConfirmed = isConfirmed;
      if (search) {
        filter.$or = [
          { name: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
        ];
      }

      const skip = (Number(page) - 1) * Number(limit);
      const total = await Subscriber.countDocuments(filter);
      const alldata = await Subscriber.find(filter)
        .select("-confirmToken -unsubscribeToken") // Hide sensitive tokens from listing
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Subscribers fetched successfully",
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

  // ✅ UPDATE SUBSCRIBER (plan or status)
  apiRouter.post("/admin/update-subscriber", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { subscriberId, plan, status } = req.body;

      if (!subscriberId) {
        return res.status(400).json({ message: "subscriberId is required." });
      }

      const updateFields = {};
      if (plan) updateFields.plan = plan;
      if (status) updateFields.status = status;

      const data = await Subscriber.findByIdAndUpdate(subscriberId, updateFields, {
        new: true,
        runValidators: true,
      }).select("-confirmToken -unsubscribeToken");

      if (!data) {
        return res.status(404).json({ message: "Subscriber not found." });
      }

      res.status(200).json({
        message: "Subscriber updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE SUBSCRIBER
  apiRouter.post("/admin/delete-subscriber", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { subscriberId } = req.body;

      if (!subscriberId) {
        return res.status(400).json({ message: "subscriberId is required." });
      }

      const deletedSubscriber = await Subscriber.findByIdAndDelete(subscriberId);

      if (!deletedSubscriber) {
        return res.status(404).json({ message: "Subscriber not found." });
      }

      res.status(200).json({
        message: "Subscriber deleted successfully.",
        deletedSubscriber,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ EXPORT SUBSCRIBERS AS CSV (super_admin only)
  apiRouter.post("/admin/export-subscribers", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { plan, status, isConfirmed } = req.body;

      const filter = {};
      if (plan) filter.plan = plan;
      if (status) filter.status = status;
      if (isConfirmed !== undefined) filter.isConfirmed = isConfirmed;

      const subscribers = await Subscriber.find(filter)
        .select("name email plan status isConfirmed confirmedAt source createdAt")
        .sort({ createdAt: -1 });

      // ✅ Build CSV string
      const headers = ["Name", "Email", "Plan", "Status", "Confirmed", "Confirmed At", "Source", "Subscribed At"];
      const rows = subscribers.map((s) => [
        s.name || "",
        s.email,
        s.plan,
        s.status,
        s.isConfirmed ? "Yes" : "No",
        s.confirmedAt ? s.confirmedAt.toISOString() : "",
        s.source || "",
        s.createdAt.toISOString(),
      ]);

      const csv = [headers, ...rows]
        .map((row) => row.map((val) => `"${String(val).replace(/"/g, '""')}"`).join(","))
        .join("\n");

      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="subscribers-${Date.now()}.csv"`);
      res.status(200).send(csv);

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ SEND NEWSLETTER EMAIL to all active confirmed subscribers
  apiRouter.post("/admin/send-newsletter", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { subject, htmlContent, plan } = req.body;

      if (!subject || !htmlContent) {
        return res.status(400).json({ message: "subject and htmlContent are required." });
      }

      // Only send to confirmed + active subscribers
      const filter = { isConfirmed: true, status: "active" };
      if (plan) filter.plan = plan; // Optionally target free or premium only

      const subscribers = await Subscriber.find(filter).select("email name unsubscribeToken");

      if (subscribers.length === 0) {
        return res.status(200).json({
          message: "No active confirmed subscribers found.",
          data: { sent: 0 },
        });
      }

      const transporter = createTransporter();
      let sent = 0;
      let failed = 0;

      // Send in batches to avoid overwhelming SMTP
      for (const subscriber of subscribers) {
        const unsubscribeUrl = `${process.env.SITE_URL}/unsubscribe/${subscriber.unsubscribeToken}`;
        const personalizedHtml = `
          ${htmlContent}
          <hr/>
          <p style="font-size:12px;color:#999;">
            You are receiving this because you subscribed to Nirman Shala Times.<br/>
            <a href="${unsubscribeUrl}">Unsubscribe</a>
          </p>
        `;

        try {
          await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: subscriber.email,
            subject,
            html: personalizedHtml,
          });
          sent++;
        } catch (_) {
          failed++;
        }
      }

      res.status(200).json({
        message: `Newsletter sent to ${sent} subscriber(s).`,
        data: { sent, failed, total: subscribers.length },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET SUBSCRIBER STATS (counts by plan, status, confirmation)
  apiRouter.post("/admin/get-subscriber-stats", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const [total, confirmed, active, premium, pending] = await Promise.all([
        Subscriber.countDocuments(),
        Subscriber.countDocuments({ isConfirmed: true }),
        Subscriber.countDocuments({ status: "active", isConfirmed: true }),
        Subscriber.countDocuments({ plan: "premium" }),
        Subscriber.countDocuments({ isConfirmed: false }),
      ]);

      res.status(200).json({
        message: "Subscriber stats fetched successfully",
        data: {
          total,
          confirmed,
          active,
          premium,
          free: total - premium,
          pendingConfirmation: pending,
        },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};