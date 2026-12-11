const mongoose = require("mongoose");

const contactReplySchema = new mongoose.Schema(
  {
    message: {
      type: String,
      required: true,
      trim: true,
    },
    sentAt: {
      type: Date,
      default: Date.now,
    },
    sentVia: {
      type: String,
      enum: ["dashboard", "gmail"],
      required: true,
    },
    gmailMessageId: {
      type: String,
      default: null,
    },
    gmailThreadId: {
      type: String,
      default: null,
    },
  },
  { _id: false },
);

const contactSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: false,
      trim: true,
      default: "",
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["new", "read", "replied"],
      default: "new",
    },
    readAt: {
      type: Date,
      default: null,
    },
    repliedAt: {
      type: Date,
      default: null,
    },
    replies: {
      type: [contactReplySchema],
      default: [],
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Contact", contactSchema);
