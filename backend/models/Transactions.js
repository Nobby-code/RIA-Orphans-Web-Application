const mongoose = require("mongoose");

const transactionsSchema = new mongoose.Schema(
  {
    // Donor information
    phone: {
      type: String,
      default: "",
    },

    fullName: {
      type: String,
      trim: true,
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
    },

    country: {
      type: String,
      default: "",
      trim: true,
    },

    // Payment amount and currency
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

    paymentMethod: {
      type: String,
      enum: ["mpesa", "paypal"],
      default: "mpesa",
    },

    // Donation classification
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

    // Existing sponsorship information
    beneficiaryId: {
      type: mongoose.Schema.Types.ObjectId,
      refPath: "beneficiaryType",
    },

    beneficiaryType: {
      type: String,
      enum: ["orphan", "widow"],
    },

    sponsorshipType: {
      type: String,
      enum: ["monthly", "one-time"],
    },

    // M-Pesa STK Push information
    checkoutRequestID: {
      type: String,
    },

    merchantRequestID: {
      type: String,
    },

    mpesaReceiptNumber: {
      type: String,
    },

    transactionDate: {
      type: String,
    },

    // PayPal information
    paypalOrderID: {
      type: String,
    },

    paypalCaptureID: {
      type: String,
    },

    // Payment status
    status: {
      type: String,
      enum: ["pending", "success", "failed"],
      default: "pending",
    },

    resultCode: {
      type: Number,
    },

    resultDesc: {
      type: String,
    },

    // M-Pesa C2B information
    source: {
      type: String,
      enum: ["stk", "c2b"],
      default: "stk",
    },

    billRefNumber: {
      type: String,
    },

    matched: {
      type: Boolean,
      default: true,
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

// Prevent duplicate M-Pesa receipts.
transactionsSchema.index(
  { mpesaReceiptNumber: 1 },
  { unique: true, sparse: true }
);

// Prevent duplicate PayPal order IDs.
transactionsSchema.index(
  { paypalOrderID: 1 },
  { unique: true, sparse: true }
);

// Prevent duplicate PayPal capture IDs.
transactionsSchema.index(
  { paypalCaptureID: 1 },
  { unique: true, sparse: true }
);

module.exports = mongoose.model("Transactions", transactionsSchema);