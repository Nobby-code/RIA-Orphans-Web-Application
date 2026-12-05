
const mongoose = require("mongoose");

const donorsListSchema = new mongoose.Schema(
  {
    // Donor information
    fullName: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },

    phone: {
      type: String,
      default: "",
      trim: true,
    },

    country: {
      type: String,
      default: "",
      trim: true,
    },

    // Donation information
    amount: {
      type: Number,
      required: true,
      min: 1,
    },

    currency: {
      type: String,
      enum: ["KES", "USD"],
      default: "KES",
    },

    donationType: {
      type: String,
      enum: ["general", "sponsorship"],
      default: "sponsorship",
    },

    donationFrequency: {
      type: String,
      enum: ["one-time", "monthly"],
      default: "one-time",
    },

    designation: {
      type: String,
      default: "General",
      trim: true,
    },

    tribute: {
      type: String,
      default: "",
      trim: true,
    },

    message: {
      type: String,
      default: "",
      trim: true,
    },

    // Payment information
    paymentMethod: {
      type: String,
      enum: ["mpesa", "paypal"],
      default: "mpesa",
    },

    // Optional beneficiary information.
    // General donations do not require these fields.
    beneficiaryId: {
      type: mongoose.Schema.Types.ObjectId,
    },

    beneficiaryType: {
      type: String,
      enum: ["orphan", "widow"],
    },

    sponsorshipType: {
      type: String,
      enum: ["monthly", "one-time"],
    },

    // M-Pesa references
    mpesaReceiptNumber: {
      type: String,
      trim: true,
    },

    // Retained for compatibility with older records/code
    mpesaTransactionId: {
      type: String,
    },

    // PayPal reference
    paypalCaptureID: {
      type: String,
      trim: true,
    },

    transactionDate: {
      type: Date,
    },

    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
  }
);

// Prevent duplicate M-Pesa receipt records.
donorsListSchema.index(
  { mpesaReceiptNumber: 1 },
  { unique: true, sparse: true }
);

// Prevent duplicate PayPal capture records.
donorsListSchema.index(
  { paypalCaptureID: 1 },
  { unique: true, sparse: true }
);

module.exports = mongoose.model("donors", donorsListSchema);
