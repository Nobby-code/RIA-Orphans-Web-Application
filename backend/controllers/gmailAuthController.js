const { google } = require("googleapis");
const crypto = require("crypto");

const pendingStates = new Map();

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

function createOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    process.env.GMAIL_REDIRECT_URI,
  );
}

// Start Gmail authorization
exports.startGmailAuth = (req, res) => {
  try {
    if (
      !process.env.GMAIL_CLIENT_ID ||
      !process.env.GMAIL_CLIENT_SECRET ||
      !process.env.GMAIL_REDIRECT_URI
    ) {
      return res.status(500).json({
        success: false,
        message: "Gmail OAuth environment variables are missing.",
      });
    }

    const state = crypto.randomBytes(32).toString("hex");

    // State expires after 10 minutes.
    pendingStates.set(state, Date.now() + 10 * 60 * 1000);

    const oauth2Client = createOAuthClient();

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: [GMAIL_SCOPE],
      state,
    });

    return res.status(200).json({
      success: true,
      authorizationUrl,
    });
  } catch (error) {
    console.error("Gmail authorization start error:", error);

    return res.status(500).json({
      success: false,
      message: "Could not start Gmail authorization.",
    });
  }
};

// Google redirects here after authorization
exports.gmailAuthCallback = async (req, res) => {
  try {
    const { code, state, error } = req.query;

    if (error) {
      return res
        .status(400)
        .send("Gmail authorization was cancelled or denied.");
    }

    if (!code || !state || !pendingStates.has(state)) {
      return res
        .status(400)
        .send(
          "Invalid or expired Gmail authorization request. Please start again.",
        );
    }

    const expiresAt = pendingStates.get(state);
    pendingStates.delete(state);

    if (Date.now() > expiresAt) {
      return res
        .status(400)
        .send("Gmail authorization request expired. Please start again.");
    }

    const oauth2Client = createOAuthClient();

    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.refresh_token) {
      return res
        .status(400)
        .send(
          "Google did not return a refresh token. Please restart authorization and grant consent.",
        );
    }

    oauth2Client.setCredentials(tokens);

    // Verify which Gmail account granted access.
    const gmail = google.gmail({
      version: "v1",
      auth: oauth2Client,
    });

    const profile = await gmail.users.getProfile({
      userId: "me",
    });

    const authorizedEmail = profile.data.emailAddress?.toLowerCase();

    const expectedEmail = (process.env.GMAIL_ACCOUNT_EMAIL || "").toLowerCase();

    if (!expectedEmail || authorizedEmail !== expectedEmail) {
      return res
        .status(403)
        .send(
          "The authorized Gmail account does not match GMAIL_ACCOUNT_EMAIL. Please check the account and try again.",
        );
    }

    // Do not log or persist the refresh token in the database.
    // Copy it into the backend environment variables.
    return res.status(200).send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>RIA Gmail Authorization</title>
      </head>
      <body style="font-family:Arial,sans-serif;max-width:750px;margin:50px auto;padding:20px;">
        <h2>Gmail authorization successful</h2>
        <p>Authorized account: <strong>${authorizedEmail}</strong></p>
        <p>Copy the refresh token below into your backend .env file as GMAIL_REFRESH_TOKEN.</p>
        <textarea id="refreshToken" readonly style="width:100%;height:110px;">${tokens.refresh_token}</textarea>
        <p>
          <button onclick="navigator.clipboard.writeText(document.getElementById('refreshToken').value)">
            Copy refresh token
          </button>
        </p>
        <p><strong>Security:</strong> Do not share this token or put it in frontend code or GitHub.</p>
      </body>
      </html>
    `);
  } catch (error) {
    console.error("Gmail authorization callback error:", error.message);

    return res
      .status(500)
      .send(
        "Gmail authorization failed. Check your backend terminal for the error.",
      );
  }
};
