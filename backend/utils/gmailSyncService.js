
const { google } = require("googleapis");
const Contact = require("../models/Contact");
const GmailSyncState = require("../models/GmailSyncState");

function getGmailClient() {
  const {
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REDIRECT_URI,
    GMAIL_REFRESH_TOKEN,
  } = process.env;

  if (
    !GMAIL_CLIENT_ID ||
    !GMAIL_CLIENT_SECRET ||
    !GMAIL_REDIRECT_URI ||
    !GMAIL_REFRESH_TOKEN
  ) {
    throw new Error("Gmail OAuth configuration is incomplete.");
  }

  const auth = new google.auth.OAuth2(
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REDIRECT_URI,
  );

  auth.setCredentials({
    refresh_token: GMAIL_REFRESH_TOKEN,
  });

  return google.gmail({
    version: "v1",
    auth,
  });
}

function normalizeSubject(subject = "") {
  return subject
    .replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/i, "")
    .replace(/^ria website enquiry\s*:\s*/i, "")
    .trim()
    .toLowerCase();
}

function normalizeText(text = "") {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function decodeBase64Url(data) {
  if (!data) return "";

  return Buffer.from(
    data.replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
}

function extractMessageBody(payload) {
  if (!payload) return "";

  let plainText = "";
  let htmlText = "";

  function walkParts(part) {
    if (part.mimeType === "text/plain" && part.body?.data) {
      plainText += decodeBase64Url(part.body.data) + "\n";
    }

    if (part.mimeType === "text/html" && part.body?.data) {
      htmlText += decodeBase64Url(part.body.data) + "\n";
    }

    if (part.parts) {
      part.parts.forEach(walkParts);
    }
  }

  walkParts(payload);

  if (plainText.trim()) return plainText.trim();

  return htmlText
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function extractEmails(value = "") {
  return [
    ...value.matchAll(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    ),
  ].map((match) => match[0].toLowerCase());
}

function getHeader(headers, name) {
  return (
    headers.find(
      (header) =>
        header.name?.toLowerCase() === name.toLowerCase(),
    )?.value || ""
  );
}

// Establish the initial checkpoint without importing old messages.
async function initializeGmailSync() {
  const gmail = getGmailClient();

  const profile = await gmail.users.getProfile({
    userId: "me",
  });

  const accountEmail = profile.data.emailAddress?.toLowerCase();
  const historyId = profile.data.historyId;

  if (
    !accountEmail ||
    accountEmail !== process.env.GMAIL_ACCOUNT_EMAIL?.toLowerCase()
  ) {
    throw new Error("Connected Gmail account does not match the configured account.");
  }

  await GmailSyncState.findOneAndUpdate(
    { accountEmail },
    {
      $set: {
        historyId: String(historyId),
        lastSyncedAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );

  return {
    initialized: true,
    message: "Gmail synchronization checkpoint created. New sent messages can now be detected.",
  };
}

async function getNewSentMessageIds(gmail, historyId) {
  const messageIds = new Set();
  let pageToken;

  let latestHistoryId = historyId;

  do {
    const response = await gmail.users.history.list({
      userId: "me",
      startHistoryId: historyId,
      historyTypes: ["messageAdded"],
      labelId: "SENT",
      pageToken,
      maxResults: 100,
    });

    const data = response.data;

    if (data.historyId) {
      latestHistoryId = String(data.historyId);
    }

    for (const history of data.history || []) {
      for (const item of history.messagesAdded || []) {
        if (item.message?.id) {
          messageIds.add(item.message.id);
        }
      }
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return {
    messageIds: [...messageIds],
    latestHistoryId,
  };
}

async function processSentMessage(gmail, messageId) {
  const response = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "full",
  });

  const message = response.data;
  const headers = message.payload?.headers || [];

  const recipients = [
    ...extractEmails(getHeader(headers, "To")),
    ...extractEmails(getHeader(headers, "Cc")),
    ...extractEmails(getHeader(headers, "Bcc")),
  ];

  const subject = normalizeSubject(
    getHeader(headers, "Subject"),
  );

  const body = extractMessageBody(message.payload);

  if (!recipients.length || !subject || !body) {
    return "skipped";
  }

  // Find enquiries addressed by this sent email.
  const contacts = await Contact.find({
    email: { $in: recipients },
  });

  const matches = contacts.filter(
    (contact) =>
      normalizeSubject(contact.subject) === subject,
  );

  // Never guess if multiple enquiries match.
  if (matches.length !== 1) {
    return "skipped";
  }

  const contact = matches[0];

  // Prevent duplicates using the Gmail message ID.
  const alreadyImported = contact.replies.some(
    (reply) => reply.gmailMessageId === message.id,
  );

  if (alreadyImported) {
    return "duplicate";
  }

  // Dashboard replies were also sent through Gmail SMTP.
  // Avoid importing those a second time.
  const normalizedBody = normalizeText(body);

  const alreadySaved = contact.replies.some((reply) => {
    const savedMessage = normalizeText(reply.message);

    return (
      savedMessage.length > 0 &&
      normalizedBody.includes(savedMessage)
    );
  });

  if (alreadySaved) {
    return "duplicate";
  }

  const sentAt = message.internalDate
    ? new Date(Number(message.internalDate))
    : new Date();

  contact.replies.push({
    message: body,
    sentAt,
    sentVia: "gmail",
    gmailMessageId: message.id,
    gmailThreadId: message.threadId || null,
  });

  contact.status = "replied";

  if (
    !contact.repliedAt ||
    sentAt > contact.repliedAt
  ) {
    contact.repliedAt = sentAt;
  }

  await contact.save();

  return "imported";
}

async function syncGmailSentReplies() {
  const gmail = getGmailClient();

  const profile = await gmail.users.getProfile({
    userId: "me",
  });

  const accountEmail = profile.data.emailAddress?.toLowerCase();

  if (
    accountEmail !== process.env.GMAIL_ACCOUNT_EMAIL?.toLowerCase()
  ) {
    throw new Error("Connected Gmail account does not match the configured account.");
  }

  const state = await GmailSyncState.findOne({
    accountEmail,
  });

  // First run creates a checkpoint instead of importing old mail.
  if (!state) {
    return initializeGmailSync();
  }

  let historyResult;

  try {
    historyResult = await getNewSentMessageIds(
      gmail,
      state.historyId,
    );
  } catch (error) {
    if (error.code === 404) {
      // Gmail history expired. Reset the checkpoint safely.
      await initializeGmailSync();

      return {
        initialized: true,
        message: "Gmail history expired. A new checkpoint has been created. No messages were imported during this reset.",
      };
    }

    throw error;
  }

  let imported = 0;
  let duplicates = 0;
  let skipped = 0;

  for (const messageId of historyResult.messageIds) {
    try {
      const result = await processSentMessage(
        gmail,
        messageId,
      );

      if (result === "imported") imported++;
      else if (result === "duplicate") duplicates++;
      else skipped++;
    } catch (error) {
      console.error(
        `Could not process Gmail message ${messageId}:`,
        error.message,
      );

      skipped++;
    }
  }

  // Save the checkpoint only after processing the batch.
  await GmailSyncState.findOneAndUpdate(
    { accountEmail },
    {
      $set: {
        historyId: historyResult.latestHistoryId,
        lastSyncedAt: new Date(),
      },
    },
  );

  return {
    initialized: false,
    checked: historyResult.messageIds.length,
    imported,
    duplicates,
    skipped,
    message: "Gmail synchronization completed.",
  };
}

module.exports = {
  initializeGmailSync,
  syncGmailSentReplies,
};
