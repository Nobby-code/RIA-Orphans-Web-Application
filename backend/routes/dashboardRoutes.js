
const express = require("express");
const router = express.Router();

const { protect, admin } = require("../middleware/auth");
const dashboardController = require("../controllers/dashboardController");

// New optimized dashboard summary
router.get(
  "/summary",
  protect,
  admin,
  dashboardController.getDashboardSummary
);

// Existing endpoints retained
router.get(
  "/donations/total",
  dashboardController.getTotalDonations
);

router.get(
  "/users/total",
  dashboardController.getTotalUsers
);

module.exports = router;
