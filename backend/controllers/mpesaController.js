
const axios = require("axios");
const getMpesaToken = require("../utils/mpesaToken");
require("dotenv").config();

const Transaction = require("../models/Transactions");
const Donor = require("../models/donors");
const sendSMS = require("../config/smsService");

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function normalizeKenyanPhone(phone) {
  if (typeof phone !== "string") return null;

  let cleaned = phone.replace(/[\s\-()]/g, "");

  if (cleaned.startsWith("+")) {
    cleaned = cleaned.slice(1);
  }

  if (cleaned.startsWith("0")) {
    cleaned = `254${cleaned.slice(1)}`;
  } else if (cleaned.startsWith("7") || cleaned.startsWith("1")) {
    cleaned = `254${cleaned}`;
  }

  return /^254[17]\d{8}$/.test(cleaned) ? cleaned : null;
}

function validEmail(email) {
  return (
    typeof email === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}

function getDonationDetails(body) {
  const {
    donationType,
    beneficiaryId,
    beneficiaryType,
    sponsorshipType,
  } = body;

  // Maintain compatibility with the old sponsorship frontend.
  const type =
    donationType ||
    (beneficiaryId ? "sponsorship" : "general");

  if (!["general", "sponsorship"].includes(type)) {
    throw new Error("Invalid donation type.");
  }

  if (type === "sponsorship") {
    if (
      !beneficiaryId ||
      !["orphan", "widow"].includes(beneficiaryType)
    ) {
      throw new Error("Valid sponsorship beneficiary details are required.");
    }

    if (!["monthly", "one-time"].includes(sponsorshipType)) {
      throw new Error("Invalid sponsorship frequency.");
    }
  }

  return {
    donationType: type,
    beneficiaryId: type === "sponsorship" ? beneficiaryId : undefined,
    beneficiaryType:
      type === "sponsorship" ? beneficiaryType : undefined,
    sponsorshipType:
      type === "sponsorship" ? sponsorshipType : undefined,
    donationFrequency:
      body.donationFrequency ||
      sponsorshipType ||
      "one-time",
  };
}

// --------------------------------------------------
// 1. INITIATE M-PESA STK PUSH
// --------------------------------------------------

exports.stkPush = async (req, res) => {
  let transaction;

  try {
    const {
      amount,
      phone,
      fullName,
      email,
      country,
      currency,
      designation,
      tribute,
      message,
      donationFrequency,
    } = req.body;

    const numericAmount = Number(amount);
    const normalizedName =
      typeof fullName === "string" ? fullName.trim() : "";

    const normalizedEmail =
      typeof email === "string" ? email.trim().toLowerCase() : "";

    const formattedPhone = normalizeKenyanPhone(phone);

    // Validate donor information.
    if (!normalizedName || !validEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Valid donor name and email are required.",
      });
    }

    if (!formattedPhone) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid Kenyan mobile number.",
      });
    }

    // M-Pesa supports KES only in this integration.
    if (currency && currency !== "KES") {
      return res.status(400).json({
        success: false,
        message: "M-Pesa payments are only supported in KES.",
      });
    }

    if (
      !Number.isFinite(numericAmount) ||
      !Number.isInteger(numericAmount) ||
      numericAmount < 1 ||
      numericAmount > 150000
    ) {
      return res.status(400).json({
        success: false,
        message: "Amount must be a whole number between 1 and 150,000 KES.",
      });
    }

    let donationDetails;

    try {
      donationDetails = getDonationDetails(req.body);
    } catch (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError.message,
      });
    }

    if (
      donationFrequency &&
      !["monthly", "one-time"].includes(donationFrequency)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid donation frequency.",
      });
    }

    // Save the pending transaction BEFORE initiating STK Push.
    transaction = await Transaction.create({
      fullName: normalizedName,
      email: normalizedEmail,
      phone: formattedPhone,
      country: country || "Kenya",
      amount: numericAmount,
      currency: "KES",
      paymentMethod: "mpesa",

      ...donationDetails,

      donationFrequency:
        donationFrequency ||
        donationDetails.donationFrequency,

      designation: designation || "General",
      tribute: tribute || "",
      message: message || "",

      status: "pending",
    });

    const token = await getMpesaToken();

    const timestamp = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);

    const password = Buffer.from(
      process.env.MPESA_SHORTCODE +
        process.env.MPESA_PASSKEY +
        timestamp
    ).toString("base64");

    const stkURL = process.env.MPESA_BASE_URL_SANDBOX;

    if (!stkURL) {
      throw new Error("M-Pesa STK endpoint is not configured.");
    }

    const stkPayload = {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: numericAmount,
      PartyA: formattedPhone,
      PartyB: process.env.MPESA_SHORTCODE,
      PhoneNumber: formattedPhone,
      CallBackURL: process.env.MPESA_CALLBACK_URL,
      AccountReference: "Donation",
      TransactionDesc: "Donation Payment",
    };

    // Do not log the password or complete STK payload.
    console.log("Initiating M-Pesa STK Push:", {
      transactionId: transaction._id,
      amount: numericAmount,
      phone: formattedPhone,
    });

    const response = await axios.post(stkURL, stkPayload, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (
      !response.data?.CheckoutRequestID ||
      !response.data?.MerchantRequestID
    ) {
      throw new Error("M-Pesa did not return the required request IDs.");
    }

    // Attach Safaricom request IDs to the pending transaction.
    await Transaction.findByIdAndUpdate(transaction._id, {
      $set: {
        checkoutRequestID: response.data.CheckoutRequestID,
        merchantRequestID: response.data.MerchantRequestID,
      },
    });

    return res.status(200).json({
      success: true,
      message: "STK Push initiated.",
      data: response.data,
    });
  } catch (error) {
    console.error(
      "M-Pesa STK Push error:",
      error.response?.data || error.message
    );

    // If the request failed before initiation, mark the record failed.
    // If Safaricom accepted the request but the response was lost,
    // investigate its status before allowing another payment attempt.
    if (transaction?._id) {
      await Transaction.findByIdAndUpdate(transaction._id, {
        $set: {
          status: "failed",
          resultDesc: "STK initiation could not be confirmed. Verify before retrying.",
        },
      }).catch((dbError) => {
        console.error("Could not update failed STK transaction:", dbError.message);
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to initiate M-Pesa payment. Verify the transaction before retrying.",
    });
  }
};

// --------------------------------------------------
// 2. SAVE OR REPAIR DONOR RECORD
// --------------------------------------------------

async function saveMpesaDonor(transaction, metadata) {
  const receiptNumber = metadata.MpesaReceiptNumber;

  if (!receiptNumber) {
    throw new Error("M-Pesa receipt number is missing.");
  }

  const donorData = {
    fullName: transaction.fullName,
    email: transaction.email,
    phone: metadata.PhoneNumber
      ? String(metadata.PhoneNumber)
      : transaction.phone,
    country: transaction.country || "Kenya",

    amount: metadata.Amount ?? transaction.amount,
    currency: "KES",

    donationType: transaction.donationType,
    donationFrequency: transaction.donationFrequency,
    designation: transaction.designation,
    tribute: transaction.tribute,
    message: transaction.message,

    paymentMethod: "mpesa",

    beneficiaryId: transaction.beneficiaryId,
    beneficiaryType: transaction.beneficiaryType,
    sponsorshipType: transaction.sponsorshipType,

    mpesaReceiptNumber: receiptNumber,
    mpesaTransactionId: receiptNumber,

    transactionDate: metadata.TransactionDate
      ? parseMpesaDate(metadata.TransactionDate)
      : new Date(),
  };

  // Upsert prevents duplicate donor records if Safaricom retries a callback.
  await Donor.findOneAndUpdate(
    { mpesaReceiptNumber: receiptNumber },
    { $setOnInsert: donorData },
    {
      upsert: true,
      new: true,
      runValidators: true,
      setDefaultsOnInsert: true,
    }
  );
}

// Convert Safaricom's YYYYMMDDHHmmss format into a Date.
function parseMpesaDate(value) {
  const dateString = String(value);

  if (!/^\d{14}$/.test(dateString)) {
    return new Date();
  }

  const year = Number(dateString.slice(0, 4));
  const month = Number(dateString.slice(4, 6)) - 1;
  const day = Number(dateString.slice(6, 8));
  const hour = Number(dateString.slice(8, 10));
  const minute = Number(dateString.slice(10, 12));
  const second = Number(dateString.slice(12, 14));

  return new Date(year, month, day, hour, minute, second);
}

// --------------------------------------------------
// 3. M-PESA CALLBACK
// --------------------------------------------------

exports.mpesaCallback = async (req, res) => {
  try {
    // Optional callback token verification.
    if (
      process.env.MPESA_CALLBACK_SECRET &&
      req.query.token !== process.env.MPESA_CALLBACK_SECRET
    ) {
      console.warn("Rejected M-Pesa callback with invalid token.");

      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const callback = req.body?.Body?.stkCallback;

    if (!callback) {
      return res.status(400).json({
        message: "Malformed callback payload.",
      });
    }

    const {
      CheckoutRequestID,
      MerchantRequestID,
      ResultCode,
      ResultDesc,
    } = callback;

    if (!CheckoutRequestID || ResultCode === undefined) {
      return res.status(400).json({
        message: "Required callback fields are missing.",
      });
    }

    const transaction = await Transaction.findOne({
      checkoutRequestID: CheckoutRequestID,
    });

    if (!transaction) {
      console.error("M-Pesa transaction not found:", CheckoutRequestID);

      return res.status(404).json({
        message: "Transaction not found.",
      });
    }

    // Failed callback.
    if (Number(ResultCode) !== 0) {
      if (transaction.status === "pending") {
        await Transaction.findOneAndUpdate(
          {
            _id: transaction._id,
            status: "pending",
          },
          {
            $set: {
              status: "failed",
              resultCode: ResultCode,
              resultDesc: ResultDesc,
            },
          }
        );

        const io = req.app.get("io");

        if (io) {
          io.to(CheckoutRequestID).emit("paymentFailed", {
            checkoutRequestID: CheckoutRequestID,
            message: "M-Pesa payment was not completed.",
          });
        }
      }

      return res.status(200).json({
        message: "M-Pesa callback processed.",
      });
    }

    // Extract successful payment metadata safely.
    const metadataItems =
      callback.CallbackMetadata?.Item || [];

    const metadata = {};

    metadataItems.forEach((item) => {
      if (item?.Name) {
        metadata[item.Name] = item.Value;
      }
    });

    if (
      metadata.Amount === undefined ||
      !metadata.MpesaReceiptNumber
    ) {
      return res.status(400).json({
        message: "Successful payment metadata is incomplete.",
      });
    }

    const paidAmount = Number(metadata.Amount);

    if (
      !Number.isFinite(paidAmount) ||
      paidAmount !== Number(transaction.amount)
    ) {
      console.error("M-Pesa amount mismatch:", {
        checkoutRequestID: CheckoutRequestID,
        expected: transaction.amount,
        received: metadata.Amount,
      });

      return res.status(409).json({
        message: "Payment amount verification failed.",
      });
    }

    // Mark successful only once.
    let updatedTransaction = transaction;
    let newlyConfirmed = false;

    if (transaction.status === "pending") {
      updatedTransaction = await Transaction.findOneAndUpdate(
        {
          _id: transaction._id,
          status: "pending",
        },
        {
          $set: {
            status: "success",
            resultCode: ResultCode,
            resultDesc: ResultDesc,
            amount: paidAmount,
            phone: metadata.PhoneNumber
              ? String(metadata.PhoneNumber)
              : transaction.phone,
            mpesaReceiptNumber: metadata.MpesaReceiptNumber,
            transactionDate: metadata.TransactionDate
              ? String(metadata.TransactionDate)
              : "",
          },
        },
        {
          new: true,
        }
      );

      newlyConfirmed = Boolean(updatedTransaction);
    }

    if (!updatedTransaction) {
      updatedTransaction = await Transaction.findById(transaction._id);
    }

    if (updatedTransaction.status !== "success") {
      return res.status(200).json({
        message: "Transaction is not in a successful state.",
      });
    }

    // Save or repair donor record even when the transaction was
    // already successful. This allows recovery after a previous DB error.
    await saveMpesaDonor(updatedTransaction, metadata);

    // Notify the frontend.
    const io = req.app.get("io");

    if (io && newlyConfirmed) {
      io.to(CheckoutRequestID).emit("paymentSuccess", {
        checkoutRequestID: CheckoutRequestID,
        donorName: updatedTransaction.fullName,
        amount: paidAmount,
        currency: "KES",
        receiptNumber: metadata.MpesaReceiptNumber,
        message: "Payment successful.",
      });
    }

    // SMS failure must not undo or invalidate a successful payment.
    if (newlyConfirmed) {
      try {
        const message =
          `Dear ${updatedTransaction.fullName}, your donation of ` +
          `KES ${paidAmount} was successful. ` +
          `M-Pesa Receipt: ${metadata.MpesaReceiptNumber}. ` +
          `Thank you for supporting Ria Orphans Education Foundation.`;

        await sendSMS({
          to: metadata.PhoneNumber
            ? String(metadata.PhoneNumber)
            : updatedTransaction.phone,
          message,
        });
      } catch (smsError) {
        console.error("Donation confirmation SMS failed:", smsError.message);
      }
    }

    return res.status(200).json({
      message: "M-Pesa payment successfully processed.",
    });
  } catch (error) {
    console.error("M-Pesa callback processing error:", error);

    return res.status(500).json({
      message: "Callback processing error.",
    });
  }
};

// --------------------------------------------------
// 4. GET ALL TRANSACTIONS
// --------------------------------------------------

exports.getTransactions = async (req, res) => {
  try {
    const transactions = await Transaction.find()
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      data: transactions,
    });
  } catch (error) {
    console.error("Error fetching transactions:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch transactions.",
    });
  }
};
