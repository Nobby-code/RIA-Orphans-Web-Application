
const mongoose = require("mongoose");

const gmailSyncStateSchema = new mongoose.Schema(
  {
    accountEmail: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    historyId: {
      type: String,
      required: true,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model(
  "GmailSyncState",
  gmailSyncStateSchema,
);
