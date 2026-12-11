const Contact = require("../models/Contact");
const nodemailer = require("nodemailer");
const mongoose = require("mongoose");

exports.submitContact = async (req, res) => {
  try {
    const { fullName, phone, email, subject, message } = req.body;

    // Validate required fields
    if (
      !fullName?.trim() ||
      !email?.trim() ||
      !subject?.trim() ||
      !message?.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill in all required fields.",
      });
    }

    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    // Prevent excessively large submissions
    if (
      fullName.length > 100 ||
      email.length > 254 ||
      subject.length > 150 ||
      message.length > 5000 ||
      (phone && phone.length > 30)
    ) {
      return res.status(400).json({
        success: false,
        message: "Some fields exceed the allowed length.",
      });
    }

    // Save message in MongoDB
    const contact = await Contact.create({
      fullName: fullName.trim(),
      phone: phone?.trim() || "",
      email: email.trim().toLowerCase(),
      subject: subject.trim(),
      message: message.trim(),
    });

    // Send email notification
    let emailSent = false;

    try {
      if (
        process.env.EMAIL_USER &&
        process.env.EMAIL_PASS &&
        process.env.CONTACT_RECEIVER_EMAIL
      ) {
        const transporter = nodemailer.createTransport({
          //   service: "gmail",
          host: "smtp.gmail.com",
          port: 587,
          secure: false,
          requireTLS: true,
          auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS,
          },
          connectionTimeout: 20000,
          greetingTimeout: 20000,
          socketTimeout: 30000,
        });

        await transporter.sendMail({
          //   from: `"RIA Orphans Foundation" <${process.env.EMAIL_USER}>`,
          from: `"${contact.fullName} (via RIA Website)" <${process.env.EMAIL_USER}>`,
          to: process.env.CONTACT_RECEIVER_EMAIL,
          replyTo: contact.email,
          subject: `RIA Website Enquiry: ${contact.subject}`,
          text: `
New contact message received from the RIA website.

Name: ${contact.fullName}
Phone: ${contact.phone || "Not provided"}
Email: ${contact.email}
Subject: ${contact.subject}

Message:
${contact.message}
          `,
        });

        emailSent = true;
      } else {
        console.error("Contact email environment variables are missing.");
      }
    } catch (emailError) {
      // The message is already saved in MongoDB.
      console.error("Contact email delivery failed:", emailError);
    }

    // Send only ONE response
    return res.status(201).json({
      success: true,
      message:
        "Thank you for contacting RIA Orphans Foundation. Your message has been received.",
      emailSent,
      data: {
        id: contact._id,
      },
    });
  } catch (error) {
    console.error("Contact submission error:", error);

    return res.status(500).json({
      success: false,
      message: "We could not process your message. Please try again later.",
    });
  }
};

// Admin: Get all contact enquiries
exports.getContacts = async (req, res) => {
  try {
    const contacts = await Contact.find()
      .sort({ createdAt: -1 })
      .select("-__v");

    return res.status(200).json({
      success: true,
      count: contacts.length,
      data: contacts,
    });
  } catch (error) {
    console.error("Get contacts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve contact enquiries.",
    });
  }
};

// Admin: Get one enquiry and automatically mark it as read
exports.getContactById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid contact ID.",
      });
    }

    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: "Contact enquiry not found.",
      });
    }

    if (contact.status === "new") {
      contact.status = "read";
      contact.readAt = new Date();
      await contact.save();
    }

    return res.status(200).json({
      success: true,
      data: contact,
    });
  } catch (error) {
    console.error("Get contact error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve contact enquiry.",
    });
  }
};

// Admin: Reply to an enquiry
exports.replyToContact = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid contact ID.",
      });
    }

    const { message } = req.body;

    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please enter a reply message.",
      });
    }

    if (message.trim().length > 5000) {
      return res.status(400).json({
        success: false,
        message: "Reply cannot exceed 5,000 characters.",
      });
    }

    const contact = await Contact.findById(req.params.id);

    if (!contact) {
      return res.status(404).json({
        success: false,
        message: "Contact enquiry not found.",
      });
    }

    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      return res.status(500).json({
        success: false,
        message: "Email service is not configured.",
      });
    }

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
      connectionTimeout: 20000,
      greetingTimeout: 20000,
      socketTimeout: 30000,
    });

    // Send the reply to the original enquirer
    await transporter.sendMail({
      from: `"RIA Orphans Foundation" <${process.env.EMAIL_USER}>`,
      to: contact.email,
      replyTo: process.env.EMAIL_USER,
      subject: `Re: ${contact.subject}`,
      text: `Dear ${contact.fullName},

${message.trim()}

Kind regards,
RIA Orphans Foundation`,
    });

    // Only update MongoDB after the email has been sent successfully
    const sentAt = new Date();

    contact.replies.push({
      message: message.trim(),
      sentAt,
      sentVia: "dashboard",
    });

    contact.status = "replied";
    contact.repliedAt = sentAt;

    await contact.save();

    return res.status(200).json({
      success: true,
      message: "Reply sent successfully.",
      data: contact,
    });
  } catch (error) {
    console.error("Reply to contact error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to send reply. Please try again.",
    });
  }
};
