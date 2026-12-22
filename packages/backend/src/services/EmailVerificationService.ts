import crypto from "crypto";
import { Repository } from "typeorm";
import { UserPreference } from "../db/entities/UserPreference";
import { config } from "../config";
import { emailService } from "./EmailService";

const VERIFICATION_TTL_MS = 15 * 60 * 1000;
const MAX_VERIFICATION_ATTEMPTS = 5;
const VERIFICATION_RESEND_COOLDOWN_MS = 60 * 1000;

export class EmailVerificationRateLimitError extends Error {}
export class InvalidEmailVerificationCodeError extends Error {}

export class EmailVerificationService {
  constructor(
    private readonly preferences: Repository<UserPreference>,
    private readonly sendCode: (email: string, code: string) => Promise<void> =
      (email, code) => emailService.sendVerificationCode(email, code),
  ) {}

  async requestVerification(userId: string, rawEmail: string): Promise<Date> {
    const email = rawEmail.trim().toLowerCase();
    const code = crypto.randomInt(100000, 1000000).toString();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + VERIFICATION_TTL_MS);
    const preferences = await this.getOrCreatePreferences(userId);
    if (
      preferences.emailVerificationRequestedAt &&
      now.getTime() - preferences.emailVerificationRequestedAt.getTime() < VERIFICATION_RESEND_COOLDOWN_MS
    ) {
      throw new EmailVerificationRateLimitError("Please wait before requesting another verification code");
    }

    preferences.pendingEmail = email;
    preferences.emailVerificationTokenHash = this.hashCode(userId, email, code);
    preferences.emailVerificationExpiresAt = expiresAt;
    preferences.emailVerificationAttempts = 0;
    preferences.emailVerificationRequestedAt = now;
    await this.preferences.save(preferences);

    try {
      await this.sendCode(email, code);
    } catch (error) {
      preferences.pendingEmail = null;
      preferences.emailVerificationTokenHash = null;
      preferences.emailVerificationExpiresAt = null;
      preferences.emailVerificationAttempts = 0;
      await this.preferences.save(preferences);
      throw error;
    }

    return expiresAt;
  }

  async verify(userId: string, rawCode: string): Promise<void> {
    const preferences = await this.preferences.findOne({ where: { userId } });
    const code = rawCode.trim();
    const expiresAt = preferences?.emailVerificationExpiresAt;

    if (
      !preferences?.pendingEmail ||
      !preferences.emailVerificationTokenHash ||
      !expiresAt ||
      expiresAt.getTime() <= Date.now() ||
      preferences.emailVerificationAttempts >= MAX_VERIFICATION_ATTEMPTS ||
      !/^\d{6}$/.test(code)
    ) {
      throw new InvalidEmailVerificationCodeError("Invalid or expired email verification code");
    }

    const expectedHash = this.hashCode(userId, preferences.pendingEmail, code);
    const actual = Buffer.from(preferences.emailVerificationTokenHash, "hex");
    const expected = Buffer.from(expectedHash, "hex");
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      preferences.emailVerificationAttempts++;
      await this.preferences.save(preferences);
      throw new InvalidEmailVerificationCodeError("Invalid or expired email verification code");
    }

    preferences.email = preferences.pendingEmail;
    preferences.emailVerified = true;
    preferences.pendingEmail = null;
    preferences.emailVerificationTokenHash = null;
    preferences.emailVerificationExpiresAt = null;
    preferences.emailVerificationAttempts = 0;
    await this.preferences.save(preferences);
  }

  private async getOrCreatePreferences(userId: string): Promise<UserPreference> {
    let preferences = await this.preferences.findOne({ where: { userId } });
    if (!preferences) {
      preferences = this.preferences.create({
        userId,
        emailEnabled: true,
        smsEnabled: false,
        pushEnabled: true,
        emailVerified: false,
        emailVerificationAttempts: 0,
      });
    }
    return preferences;
  }

  private hashCode(userId: string, email: string, code: string): string {
    return crypto
      .createHmac("sha256", config.jwtSecret)
      .update(`${userId}\0${email}\0${code}`)
      .digest("hex");
  }
}