const multer = require("multer");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const cloudinary = require("cloudinary").v2;

// ✅ Configure Cloudinary (uses env variables)
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// ✅ Allowed MIME types (SRS section 11.2)
const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "video/mp4",
  "video/webm",
];

// ✅ Determine Cloudinary folder by MIME type
const getFolderByMime = (mimeType) => {
  if (mimeType.startsWith("image/")) return "nirman-shala/images";
  if (mimeType === "application/pdf") return "nirman-shala/pdfs";
  if (mimeType.startsWith("video/")) return "nirman-shala/videos";
  return "nirman-shala/documents";
};

// ✅ Cloudinary storage config
const storage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => {
    const folder = getFolderByMime(file.mimetype);
    const resourceType = file.mimetype.startsWith("video/") ? "video" : "auto";
    return {
      folder,
      resource_type: resourceType,
      // Keep original filename (sanitised)
      public_id: `${Date.now()}-${file.originalname.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "")}`,
    };
  },
});

// ✅ File filter — reject disallowed types
const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`File type not allowed: ${file.mimetype}`), false);
  }
};

// ✅ Multer instance — max 10MB per file (SRS section 11.2)
const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

// ✅ Export cloudinary too (needed for delete in controller)
module.exports = { upload, cloudinary };