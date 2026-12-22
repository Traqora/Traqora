import sgMail from "@sendgrid/mail";
import nodemailer from "nodemailer";
import { config } from "../config";
import * as templatesV1 from "../templates/emails/v1";

class EmailService {
  private senderEmail: string;

  constructor() {
    if (config.sendgridApiKey) {
      sgMail.setApiKey(config.sendgridApiKey);
    }
    this.senderEmail = config.emailFrom || "noreply@traqora.com";
  }

  public async send(to: string, type: string, data: any) {
    if (!config.sendgridApiKey) {
      console.warn("SendGrid API key not configured. Skipping email send.");
      return;
    }

    let template;
    // Basic versioning routing
    switch (type) {
      case "booking":
        template = templatesV1.bookingTemplate(data);
        break;
      case "reminder":
        template = templatesV1.reminderTemplate(data);
        break;
      case "refund":
        template = templatesV1.refundTemplate(data);
        break;
      default:
        throw new Error(`Email template not found for type: ${type}`);
    }

    const msg = {
      to,
      from: this.senderEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
    };

    try {
      await sgMail.send(msg);
      console.log(`Email sent successfully to ${to} for type ${type}`);
    } catch (error: any) {
      console.error(
        "Error sending email:",
        error.response?.body || error.message,
      );
      throw error;
    }
  }

  public async sendVerificationCode(to: string, code: string): Promise<void> {
    const message = {
      from: this.senderEmail,
      to,
      subject: "Verify your Traqora email address",
      text: `Your Traqora verification code is ${code}. It expires in 15 minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your Traqora verification code is <strong>${code}</strong>.</p><p>It expires in 15 minutes. If you did not request this, you can ignore this email.</p>`,
    };

    if (config.emailProvider === 'sendgrid' && config.sendgridApiKey) {
      await sgMail.send(message);
      return;
    }

    if (
      config.emailProvider === 'smtp' &&
      config.smtpHost &&
      config.smtpUser &&
      config.smtpPassword
    ) {
      const transport = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        auth: { user: config.smtpUser, pass: config.smtpPassword },
      });
      try {
        await transport.sendMail(message);
      } finally {
        transport.close();
      }
      return;
    }

    throw new Error("Email verification delivery is not configured");
  }
}

export const emailService = new EmailService();
