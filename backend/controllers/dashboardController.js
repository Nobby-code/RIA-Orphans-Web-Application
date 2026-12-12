const Transaction = require("../models/Transactions");
const User = require("../models/User");
const Orphan = require("../models/Orphan");
const Widow = require("../models/Widow");
const Donor = require("../models/donors");

// Dashboard summary
// GET /api/dashboard/summary
// Access: Admin
exports.getDashboardSummary = async (req, res) => {
  try {
    const [
      totalOrphans,
      totalWidows,
      totalDonors,
      totalUsers,
      donationResults,
      orphanGenderStats,
      orphanTypeStats,
      orphanAgeStats,
      recentOrphans,
      recentWidows,
    ] = await Promise.all([
      Orphan.countDocuments(),
      Widow.countDocuments(),
      Donor.countDocuments(),
      User.countDocuments(),

      // Count confirmed donations separately by currency.
      Transaction.aggregate([
        {
          $match: {
            status: "success",
          },
        },
        {
          $group: {
            _id: "$currency",
            total: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),

      // Orphan statistics by gender.
      Orphan.aggregate([
        {
          $group: {
            _id: { $ifNull: ["$gender", "Unknown"] },
            count: { $sum: 1 },
          },
        },
      ]),

      // Orphan statistics by orphan type.
      Orphan.aggregate([
        {
          $group: {
            _id: { $ifNull: ["$orphanType", "Unknown"] },
            count: { $sum: 1 },
          },
        },
      ]),

      // Orphan age distribution statistics.
      Orphan.aggregate([
        {
          $match: {
            dob: { $type: "date" },
          },
        },
        {
          $addFields: {
            age: {
              $dateDiff: {
                startDate: "$dob",
                endDate: "$$NOW",
                unit: "year",
              },
            },
          },
        },
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  { case: { $lte: ["$age", 5] }, then: "0-5" },
                  { case: { $lte: ["$age", 10] }, then: "6-10" },
                  { case: { $lte: ["$age", 15] }, then: "11-15" },
                  { case: { $lte: ["$age", 18] }, then: "16-18" },
                ],
                default: "19+",
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),

      // Only retrieve the five latest orphan records.
      Orphan.find()
        .select(
          "name programNumber gender orphanType image createdAt dob contact description",
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .lean(),

      // Only retrieve the five latest widow records.
      Widow.find()
        .select(
          "name programNumber location image createdAt dob numberOfChildren description",
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .lean(),
    ]);

    // Avoid adding KES and USD together.
    const donations = {
      KES: 0,
      USD: 0,
      successfulTransactions: 0,
    };

    donationResults.forEach((item) => {
      if (item._id === "KES" || item._id === "USD") {
        donations[item._id] = item.total;
      }

      donations.successfulTransactions += item.count;
    });

    res.status(200).json({
      success: true,
      data: {
        totals: {
          orphans: totalOrphans,
          widows: totalWidows,
          donors: totalDonors,
          users: totalUsers,
        },

        donations,

        charts: {
          orphanGender: orphanGenderStats.map((item) => ({
            label: item._id,
            count: item.count,
          })),

          orphanType: orphanTypeStats.map((item) => ({
            label: item._id,
            count: item.count,
          })),

          ageGroups: orphanAgeStats.map((item) => ({
            label: item._id,
            count: item.count,
          })),

        },

        recentOrphans,
        recentWidows,
      },
    });
  } catch (error) {
    console.error("Dashboard summary error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load dashboard summary.",
    });
  }
};

// Existing total donations endpoint.
// Retained for compatibility with existing frontend calls.
exports.getTotalDonations = async (req, res) => {
  try {
    const result = await Transaction.aggregate([
      {
        $group: {
          _id: null,
          total: { $sum: "$amount" },
        },
      },
    ]);

    const total = result[0] ? result[0].total : 0;

    res.json({ success: true, total });
  } catch (err) {
    console.error("Total donations error:", err.message);

    res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// Existing total users endpoint.
// Retained for compatibility.
exports.getTotalUsers = async (req, res) => {
  try {
    const count = await User.countDocuments();

    res.json({
      success: true,
      total: count,
    });
  } catch (err) {
    console.error("Total users error:", err.message);

    res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
