const express = require("express");
const apiRouter = express.Router();
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const User = require("../models/user.model");

// ✅ Helpers
const generateAccessToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "24h",
  });

const generateRefreshToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "7d",
  });

const hashToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

// ✅ Auth middleware (used internally in protected routes)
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

// ✅ In-memory login rate limiter (replace with Redis in production)
const loginAttempts = new Map();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

module.exports = function (app) {

  // ✅ LOGIN
  apiRouter.post("/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      const ip = req.ip;

      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required." });
      }

      // Rate limit check
      const record = loginAttempts.get(ip);
      if (record && Date.now() - record.firstAttemptAt < WINDOW_MS && record.count >= MAX_ATTEMPTS) {
        return res.status(429).json({ message: "Too many failed attempts. Try again after 15 minutes." });
      }

      const user = await User.findOne({ email }).select("+password +refreshToken");
      if (!user || !(await user.comparePassword(password))) {
        // Record failed attempt
        if (!record || Date.now() - record.firstAttemptAt > WINDOW_MS) {
          loginAttempts.set(ip, { count: 1, firstAttemptAt: Date.now() });
        } else {
          record.count += 1;
          loginAttempts.set(ip, record);
        }
        return res.status(401).json({ message: "Invalid email or password." });
      }

      if (!user.isActive) {
        return res.status(401).json({ message: "Account deactivated. Contact admin." });
      }

      loginAttempts.delete(ip);

      const accessToken = generateAccessToken(user._id);
      const refreshToken = generateRefreshToken(user._id);

      user.refreshToken = hashToken(refreshToken);
      user.lastLogin = new Date();
      await user.save({ validateBeforeSave: false });

      const userData = user.toObject();
      delete userData.password;
      delete userData.refreshToken;

      res.status(200).json({
        message: "Login successful",
        data: { accessToken, refreshToken, user: userData },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ LOGOUT
  apiRouter.post("/logout", protect, async (req, res) => {
    try {
      await User.findByIdAndUpdate(req.user._id, { refreshToken: null });
      res.status(200).json({ message: "Logged out successfully." });
    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ REFRESH TOKEN
  apiRouter.post("/refresh-token", async (req, res) => {
    try {
      const { refreshToken } = req.body;

      if (!refreshToken) {
        return res.status(400).json({ message: "Refresh token is required." });
      }

      let decoded;
      try {
        decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
      } catch {
        return res.status(401).json({ message: "Invalid or expired refresh token." });
      }

      const user = await User.findById(decoded.id).select("+refreshToken");
      if (!user || user.refreshToken !== hashToken(refreshToken)) {
        return res.status(401).json({ message: "Refresh token is invalid or revoked." });
      }

      const newAccessToken = generateAccessToken(user._id);
      const newRefreshToken = generateRefreshToken(user._id);

      user.refreshToken = hashToken(newRefreshToken);
      await user.save({ validateBeforeSave: false });

      res.status(200).json({
        message: "Token refreshed successfully.",
        data: { accessToken: newAccessToken, refreshToken: newRefreshToken },
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ FORGOT PASSWORD
  apiRouter.post("/forgot-password", async (req, res) => {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({ message: "Email is required." });
      }

      const user = await User.findOne({ email });

      // Always return 200 to prevent email enumeration
      if (!user) {
        return res.status(200).json({ message: "If that email exists, a reset link has been sent." });
      }

      const resetToken = crypto.randomBytes(32).toString("hex");
      user.passwordResetToken = hashToken(resetToken);
      user.passwordResetExpires = Date.now() + 60 * 60 * 1000; // 1 hour
      await user.save({ validateBeforeSave: false });

      const resetUrl = `${process.env.ADMIN_URL}/reset-password/${resetToken}`;

      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });

      await transporter.sendMail({
        from: process.env.EMAIL_FROM,
        to: user.email,
        subject: "Nirman Shala Times — Password Reset",
        html: `<p>Hi ${user.name},</p><p>Reset your password here: <a href="${resetUrl}">${resetUrl}</a></p><p>Link expires in 1 hour.</p>`,
      });

      res.status(200).json({ message: "If that email exists, a reset link has been sent." });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ RESET PASSWORD
  apiRouter.post("/reset-password", async (req, res) => {
    try {
      const { token, password } = req.body;

      if (!token || !password) {
        return res.status(400).json({ message: "Token and new password are required." });
      }

      const user = await User.findOne({
        passwordResetToken: hashToken(token),
        passwordResetExpires: { $gt: Date.now() },
      });

      if (!user) {
        return res.status(400).json({ message: "Reset token is invalid or has expired." });
      }

      user.password = password; // pre-save hook hashes it
      user.passwordResetToken = null;
      user.passwordResetExpires = null;
      await user.save();

      res.status(200).json({ message: "Password reset successful. You can now log in." });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET MY PROFILE
  apiRouter.post("/get-me", protect, async (req, res) => {
    try {
      res.status(200).json({
        message: "Profile fetched successfully",
        data: req.user,
      });
    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE MY PROFILE
  apiRouter.post("/update-me", protect, async (req, res) => {
    try {
      const { name, email, password, currentPassword } = req.body;

      const user = await User.findById(req.user._id).select("+password");

      if (name) user.name = name.trim();
      if (email) user.email = email.toLowerCase().trim();

      if (password) {
        if (!currentPassword) {
          return res.status(400).json({ message: "Current password is required to set a new password." });
        }
        const isMatch = await user.comparePassword(currentPassword);
        if (!isMatch) {
          return res.status(401).json({ message: "Current password is incorrect." });
        }
        user.password = password;
      }

      await user.save();

      const updated = user.toObject();
      delete updated.password;

      res.status(200).json({
        message: "Profile updated successfully.",
        data: updated,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ADMIN USER MANAGEMENT (super_admin only)
  // ============================================================

  // ✅ GET ALL USERS
  apiRouter.post("/get-all-users", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { page = 1, limit = 10, search, role, isActive } = req.body;

      const filter = {};
      if (search) {
        filter.$or = [
          { name: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
        ];
      }
      if (role) filter.role = role;
      if (isActive !== undefined) filter.isActive = isActive;

      const skip = (Number(page) - 1) * Number(limit);
      const total = await User.countDocuments(filter);
      const alldata = await User.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit));

      res.status(200).json({
        message: "Users fetched successfully",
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

  // ✅ CREATE USER
  apiRouter.post("/create-user", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { name, email, password, role, avatar } = req.body;

      if (!name || !email || !password || !role) {
        return res.status(400).json({ message: "name, email, password, and role are required." });
      }

      const existing = await User.findOne({ email });
      if (existing) {
        return res.status(409).json({ message: "A user with that email already exists." });
      }

      const data = await User.create({ name, email, password, role, avatar });

      // Send welcome email (best-effort)
      try {
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT) || 587,
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        await transporter.sendMail({
          from: process.env.EMAIL_FROM,
          to: data.email,
          subject: "Welcome to Nirman Shala Times CMS",
          html: `<p>Hi ${data.name},</p><p>Your CMS account has been created with the role: <strong>${data.role}</strong>.</p><p>Login at: <a href="${process.env.ADMIN_URL}">${process.env.ADMIN_URL}</a></p>`,
        });
      } catch (_) { /* non-fatal */ }

      const user = data.toObject();
      delete user.password;

      res.status(201).json({
        message: "User created successfully.",
        data: user,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ GET USER BY ID
  apiRouter.post("/get-user", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { userId } = req.body;

      if (!userId) {
        return res.status(400).json({ message: "userId is required." });
      }

      const data = await User.findById(userId);
      if (!data) {
        return res.status(404).json({ message: "User not found." });
      }

      res.status(200).json({
        message: "User fetched successfully",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE USER
  apiRouter.post("/update-user", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { userId, name, role, avatar } = req.body;

      if (!userId) {
        return res.status(400).json({ message: "userId is required." });
      }

      const updateFields = {};
      if (name) updateFields.name = name.trim();
      if (role) updateFields.role = role;
      if (avatar !== undefined) updateFields.avatar = avatar;

      const data = await User.findByIdAndUpdate(userId, updateFields, { new: true, runValidators: true });

      if (!data) {
        return res.status(404).json({ message: "User not found." });
      }

      res.status(200).json({
        message: "User updated successfully.",
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ UPDATE USER STATUS (activate / deactivate)
  apiRouter.post("/update-user-status", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { userId, isActive } = req.body;

      if (!userId || isActive === undefined) {
        return res.status(400).json({ message: "userId and isActive are required." });
      }

      if (userId === req.user._id.toString()) {
        return res.status(400).json({ message: "You cannot deactivate your own account." });
      }

      const data = await User.findByIdAndUpdate(userId, { isActive }, { new: true });

      if (!data) {
        return res.status(404).json({ message: "User not found." });
      }

      res.status(200).json({
        message: `User ${isActive ? "activated" : "deactivated"} successfully.`,
        data,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  // ✅ DELETE USER
  apiRouter.post("/delete-user", protect, restrictTo("super_admin"), async (req, res) => {
    try {
      const { userId } = req.body;

      if (!userId) {
        return res.status(400).json({ message: "userId is required." });
      }

      if (userId === req.user._id.toString()) {
        return res.status(400).json({ message: "You cannot delete your own account." });
      }

      const deletedUser = await User.findByIdAndDelete(userId);

      if (!deletedUser) {
        return res.status(404).json({ message: "User not found." });
      }

      res.status(200).json({
        message: "User deleted successfully.",
        deletedUser,
      });

    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  });

  app.use("/", apiRouter);
};