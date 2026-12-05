
const Transaction = require("../models/Transactions");
const Donor = require("../models/donors");

const PAYPAL_BASE_URL =
  process.env.PAYPAL_MODE === "sandbox"
    ? "https://api-m.sandbox.paypal.com"
    : "https://api-m.paypal.com";

// --------------------------------------------------
// 1. GET PAYPAL ACCESS TOKEN
// --------------------------------------------------

async function getPayPalAccessToken() {
  const {
    PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET,
  } = process.env;

  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    throw new Error("PayPal credentials are missing.");
  }

  const credentials = Buffer.from(
    `${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`
  ).toString("base64");

  const response = await fetch(
    `${PAYPAL_BASE_URL}/v1/oauth2/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    }
  );

  const data = await response.json();

  if (!response.ok || !data.access_token) {
    console.error("PayPal authentication error:", data);
    throw new Error("PayPal authentication failed.");
  }

  return data.access_token;
}

// --------------------------------------------------
// 2. DONATION VALIDATION
// --------------------------------------------------

function mongooseIdIsValid(id) {
  return (
    typeof id === "string" &&
    /^[a-f\d]{24}$/i.test(id)
  );
}

function getDonationDetails(body) {
  const {
    donationType,
    beneficiaryId,
    beneficiaryType,
    sponsorshipType,
    donationFrequency,
  } = body;

  // Support the previous sponsorship frontend.
  const type =
    donationType ||
    (beneficiaryId ? "sponsorship" : "general");

  if (!["general", "sponsorship"].includes(type)) {
    throw new Error("Invalid donation type.");
  }

  if (type === "sponsorship") {
    if (
      !mongooseIdIsValid(beneficiaryId) ||
      !["orphan", "widow"].includes(beneficiaryType)
    ) {
      throw new Error(
        "Valid sponsorship beneficiary details are required."
      );
    }

    if (!["monthly", "one-time"].includes(sponsorshipType)) {
      throw new Error("Invalid sponsorship frequency.");
    }
  }

  const frequency =
    donationFrequency ||
    sponsorshipType ||
    "one-time";

  if (!["monthly", "one-time"].includes(frequency)) {
    throw new Error("Invalid donation frequency.");
  }

  return {
    donationType: type,

    beneficiaryId:
      type === "sponsorship" ? beneficiaryId : undefined,

    beneficiaryType:
      type === "sponsorship" ? beneficiaryType : undefined,

    sponsorshipType:
      type === "sponsorship" ? sponsorshipType : undefined,

    donationFrequency: frequency,
  };
}

// --------------------------------------------------
// 3. CREATE PAYPAL ORDER
// --------------------------------------------------

exports.createOrder = async (req, res) => {
  let transaction;

  try {
    const {
      amount,
      currency,
      fullName,
      email,
      phone,
      country,
      designation,
      tribute,
      message,
    } = req.body;

    const numericAmount = Number(amount);

    const normalizedName =
      typeof fullName === "string"
        ? fullName.trim()
        : "";

    const normalizedEmail =
      typeof email === "string"
        ? email.trim().toLowerCase()
        : "";

    const normalizedPhone =
      typeof phone === "string"
        ? phone.trim()
        : "";

    // Validate donor information.
    if (
      !normalizedName ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid donor name and email are required.",
      });
    }

    // Validate donation amount.
    if (
      !Number.isFinite(numericAmount) ||
      numericAmount < 1 ||
      numericAmount > 1000000
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid donation amount.",
      });
    }

    // This PayPal integration currently supports USD only.
    if (currency && currency !== "USD") {
      return res.status(400).json({
        success: false,
        message: "PayPal payments are currently supported in USD only.",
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

    // Save pending transaction before contacting PayPal.
    transaction = await Transaction.create({
      fullName: normalizedName,
      email: normalizedEmail,
      phone: normalizedPhone,
      country: country || "",
      amount: numericAmount,
      currency: "USD",
      paymentMethod: "paypal",

      ...donationDetails,

      designation: designation || "General",
      tribute: tribute || "",
      message: message || "",

      status: "pending",
    });

    const accessToken = await getPayPalAccessToken();

    console.log(
      "Creating PayPal order for transaction:",
      transaction._id.toString()
    );

    const orderPayload = {
      intent: "CAPTURE",

      purchase_units: [
        {
          custom_id: transaction._id.toString(),

          description: "Donation to Ria Orphans Education Foundation",

          amount: {
            currency_code: "USD",
            value: numericAmount.toFixed(2),
          },
        },
      ],
    };

    const response = await fetch(
      `${PAYPAL_BASE_URL}/v2/checkout/orders`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",

          // PayPal idempotency key.
          "PayPal-Request-Id":
            `ria-create-${transaction._id}`,
        },
        body: JSON.stringify(orderPayload),
      }
    );

    const order = await response.json();

    if (!response.ok || !order.id) {
      console.error("PayPal order creation failed:", order);

      await Transaction.updateOne(
        {
          _id: transaction._id,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            resultDesc: "Could not create PayPal order.",
          },
        }
      );

      return res.status(502).json({
        success: false,
        message: "Could not create PayPal order.",
      });
    }

    const approveUrl = order.links?.find(
      (link) => link.rel === "approve"
    )?.href;

    if (!approveUrl) {
      await Transaction.updateOne(
        {
          _id: transaction._id,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            resultDesc: "PayPal approval URL was missing.",
          },
        }
      );

      return res.status(502).json({
        success: false,
        message: "Could not get PayPal checkout approval link.",
      });
    }

    // Save PayPal order ID.
    await Transaction.updateOne(
      { _id: transaction._id },
      {
        $set: {
          paypalOrderID: order.id,
        },
      }
    );

    return res.status(201).json({
      success: true,
      message: "PayPal order created successfully.",
      orderID: order.id,
      approveUrl,
    });
  } catch (error) {
    console.error(
      "PayPal create-order error:",
      error.message
    );

    if (transaction?._id) {
      await Transaction.updateOne(
        {
          _id: transaction._id,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            resultDesc: "PayPal order creation failed.",
          },
        }
      ).catch((dbError) => {
        console.error(
          "Transaction update error:",
          dbError.message
        );
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to start PayPal checkout.",
    });
  }
};

// --------------------------------------------------
// 4. CAPTURE OR RECONCILE PAYPAL PAYMENT
// --------------------------------------------------

exports.captureOrder = async (req, res) => {
  try {
    const { orderID } = req.body;

    if (
      typeof orderID !== "string" ||
      !/^[A-Z0-9-]{10,50}$/i.test(orderID)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid PayPal order ID.",
      });
    }

    // Find the transaction associated with this order.
    const transaction = await Transaction.findOne({
      paypalOrderID: orderID,
      paymentMethod: "paypal",
    });

    if (!transaction) {
      return res.status(404).json({
        success: false,
        message: "Donation transaction not found.",
      });
    }

    if (transaction.status === "failed") {
      return res.status(409).json({
        success: false,
        message:
          "This transaction is marked failed. Verify its status before retrying.",
      });
    }

    if (!["pending", "success"].includes(transaction.status)) {
      return res.status(409).json({
        success: false,
        message: "Transaction cannot be processed in its current state.",
      });
    }

    const wasAlreadySuccessful =
      transaction.status === "success";

    const accessToken = await getPayPalAccessToken();

    // Retrieve the order before attempting capture.
    const orderResponse = await fetch(
      `${PAYPAL_BASE_URL}/v2/checkout/orders/${encodeURIComponent(orderID)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      }
    );

    const orderData = await orderResponse.json();

    if (!orderResponse.ok) {
      console.error("PayPal order lookup failed:", orderData);

      return res.status(502).json({
        success: false,
        message: "Could not verify the PayPal order.",
      });
    }

    if (orderData.id !== orderID) {
      return res.status(409).json({
        success: false,
        message: "PayPal order ID does not match.",
      });
    }

    let result;

    if (orderData.status === "COMPLETED") {
      // Payment was already captured.
      result = orderData;
    } else if (orderData.status === "APPROVED") {
      // Capture only an approved order.
      const captureResponse = await fetch(
        `${PAYPAL_BASE_URL}/v2/checkout/orders/${encodeURIComponent(orderID)}/capture`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",

            // Reuse this key for safe capture retries.
            "PayPal-Request-Id":
              `ria-capture-${transaction._id}`,
          },
          body: JSON.stringify({}),
        }
      );

      result = await captureResponse.json();

      if (!captureResponse.ok) {
        console.error("PayPal capture failed:", result);

        return res.status(502).json({
          success: false,
          message:
            "Capture could not be confirmed. Check PayPal order status before retrying.",
        });
      }
    } else {
      return res.status(409).json({
        success: false,
        message:
          `PayPal order is not ready for capture. Current status: ${orderData.status}`,
      });
    }

    // --------------------------------------------------
    // EXTRACT PAYMENT INFORMATION
    // --------------------------------------------------

    const originalPurchaseUnit =
      orderData.purchase_units?.[0];

    const resultPurchaseUnit =
      result.purchase_units?.[0];

    const capture =
      resultPurchaseUnit?.payments?.captures?.[0];

    // Never access capture fields before confirming capture exists.
    if (!capture) {
      return res.status(409).json({
        success: false,
        message: "PayPal capture information is missing.",
      });
    }

    const capturedAt = capture.create_time
      ? new Date(capture.create_time)
      : null;

    if (
      !capturedAt ||
      Number.isNaN(capturedAt.getTime())
    ) {
      return res.status(409).json({
        success: false,
        message: "PayPal returned an invalid capture date.",
      });
    }

    // --------------------------------------------------
    // VERIFY PAYMENT
    // --------------------------------------------------

    const expectedAmount =
      Number(transaction.amount).toFixed(2);

    const actualAmount =
      Number(capture.amount?.value);

    const checks = {
      orderIdMatches: result.id === orderID,

      orderCompleted:
        result.status === "COMPLETED",

      customIdMatches:
        originalPurchaseUnit?.custom_id ===
        transaction._id.toString(),

      captureCompleted:
        capture.status === "COMPLETED",

      captureIdExists:
        Boolean(capture.id),

      currencyMatches:
        capture.amount?.currency_code ===
        transaction.currency,

      amountIsValid:
        Number.isFinite(actualAmount),

      amountMatches:
        Number.isFinite(actualAmount) &&
        actualAmount.toFixed(2) === expectedAmount,
    };

    console.log("PayPal verification checks:", checks);

    if (Object.values(checks).some(
      (passed) => !passed
    )) {
      console.error("PayPal verification failed:", {
        orderID,
        expectedAmount,
        actualAmount: capture.amount?.value,
        expectedCurrency: transaction.currency,
        actualCurrency: capture.amount?.currency_code,
      });

      return res.status(409).json({
        success: false,
        message: "Payment details could not be verified.",
      });
    }

    // --------------------------------------------------
    // UPDATE TRANSACTION
    // --------------------------------------------------

    const updatedTransaction =
      await Transaction.findOneAndUpdate(
        {
          _id: transaction._id,
          status: { $in: ["pending", "success"] },
        },
        {
          $set: {
            status: "success",
            paypalCaptureID: capture.id,
            resultDesc: "PayPal payment completed.",
            transactionDate: capturedAt.toISOString(),
          },
        },
        {
          new: true,
          runValidators: true,
        }
      );

    if (!updatedTransaction) {
      return res.status(409).json({
        success: false,
        message:
          "Transaction changed during processing. Verify before retrying.",
      });
    }

    // --------------------------------------------------
    // SAVE DONOR RECORD
    // --------------------------------------------------

    const donorData = {
      fullName: transaction.fullName,
      email: transaction.email,
      phone: transaction.phone || "",
      country: transaction.country || "",

      amount: transaction.amount,
      currency: transaction.currency,

      donationType: transaction.donationType,
      donationFrequency: transaction.donationFrequency,

      designation: transaction.designation,
      tribute: transaction.tribute,
      message: transaction.message,

      paymentMethod: "paypal",

      beneficiaryId: transaction.beneficiaryId,
      beneficiaryType: transaction.beneficiaryType,
      sponsorshipType: transaction.sponsorshipType,

      paypalCaptureID: capture.id,
      transactionDate: capturedAt,
    };

    // Upsert ensures one donor record per PayPal capture.
    await Donor.findOneAndUpdate(
      {
        paypalCaptureID: capture.id,
      },
      {
        $setOnInsert: donorData,
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    // --------------------------------------------------
    // SOCKET.IO NOTIFICATION
    // --------------------------------------------------

    const io = req.app.get("io");

    if (io && !wasAlreadySuccessful) {
      io.emit("paymentSuccess", {
        paymentMethod: "paypal",
        orderID,
        donorName: transaction.fullName,
        amount: transaction.amount,
        currency: transaction.currency,
        receiptNumber: capture.id,
        message: "Donation payment successful.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "PayPal donation payment completed.",
      orderID,
      captureID: capture.id,
      status: "COMPLETED",
    });
  } catch (error) {
    console.error(
      "PayPal capture error:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Payment processing needs verification. Check PayPal and MongoDB before retrying.",
    });
  }
};

// --------------------------------------------------
// 5. PAYPAL ORDER STATUS
// --------------------------------------------------

// This endpoint should remain protected by admin middleware.
exports.getOrderStatus = async (req, res) => {
  try {
    const { orderID } = req.body;

    if (
      typeof orderID !== "string" ||
      !/^[A-Z0-9-]{10,50}$/i.test(orderID)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid PayPal order ID is required.",
      });
    }

    const accessToken = await getPayPalAccessToken();

    const response = await fetch(
      `${PAYPAL_BASE_URL}/v2/checkout/orders/${encodeURIComponent(orderID)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("PayPal order lookup failed:", data);

      return res.status(502).json({
        success: false,
        message: "Could not retrieve PayPal order status.",
      });
    }

    const purchaseUnit =
      data.purchase_units?.[0];

    const capture =
      purchaseUnit?.payments?.captures?.[0];

    return res.status(200).json({
      success: true,
      orderID: data.id,
      status: data.status,

      purchaseUnitReference:
        purchaseUnit?.custom_id || null,

      capture: capture
        ? {
            id: capture.id,
            status: capture.status,
            amount: capture.amount?.value,
            currency: capture.amount?.currency_code,
          }
        : null,
    });
  } catch (error) {
    console.error(
      "PayPal order status error:",
      error.message
    );

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve PayPal order status.",
    });
  }
};
