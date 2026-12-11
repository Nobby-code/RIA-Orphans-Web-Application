
const express = require("express");
const router = express.Router();

const {
  startGmailAuth,
  gmailAuthCallback,
} = require("../controllers/gmailAuthController");

const {
  initializeGmailSync,
  syncGmailSentReplies,
} = require("../utils/gmailSyncService");

const { protect, admin } = require("../middleware/auth");

// OAuth authorization
router.get("/auth", protect, admin, startGmailAuth);
router.get("/callback", gmailAuthCallback);

// Initialize Gmail synchronization checkpoint
router.post("/sync/initialize", protect, admin, async (req, res) => {
  try {
    const result = await initializeGmailSync();

    return res.status(200).json({
      success: true,
      message: "Gmail synchronization initialized successfully.",
      data: result,
    });
  } catch (error) {
    console.error("Gmail sync initialization failed:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to initialize Gmail synchronization.",
    });
  }
});

// Manually synchronize sent Gmail replies
router.post("/sync", protect, admin, async (req, res) => {
  try {
    const result = await syncGmailSentReplies();

    return res.status(200).json({
      success: true,
      message: "Gmail synchronization completed.",
      data: result,
    });
  } catch (error) {
    console.error("Gmail synchronization failed:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to synchronize Gmail replies.",
    });
  }
});

module.exports = router;
