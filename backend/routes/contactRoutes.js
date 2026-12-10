
const express = require("express");
const router = express.Router();
const rateLimit = require("express-rate-limit");

const { submitContact, getContacts, getContactById, replyToContact } = require("../controllers/contactController");
const { protect, admin } = require("../middleware/auth");

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many messages submitted. Please try again later.",
  },
});

// Public: Submit contact enquiry
router.post("/", contactLimiter, submitContact);

// Admin: Get all contact enquiries
router.get("/", protect, admin, getContacts);

// Admin: Get one enquiry and automatically mark it as read
router.get("/:id", protect, admin, getContactById);

// Admin: Reply to a contact enquiry
router.post("/:id/reply", protect, admin, replyToContact);

module.exports = router;
