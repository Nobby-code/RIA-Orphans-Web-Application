const Contact = require("../models/Contact");
const nodemailer = require("nodemailer");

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
          from: `"RIA Orphans Foundation" <${process.env.EMAIL_USER}>`,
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
