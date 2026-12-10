import type { MigrationInterface, QueryRunner } from 'typeorm';

const BEFORE = `
  'BOOKING_REQUESTED', 'BOOKING_ACCEPTED', 'BOOKING_CONFIRMED',
  'BOOKING_PAID', 'PAYMENT_FAILED', 'REFUND_ISSUED',
  'DEPOSIT_RETURNED', 'PAYOUT_SENT', 'BOOKING_DECLINED',
  'BOOKING_EXPIRED', 'BOOKING_CANCELLED', 'OFFER_RECEIVED',
  'OFFER_BOOKED', 'MESSAGES_UNREAD', 'HANDOFF_QUESTION',
  'BOOKING_RETURNED', 'BOOKING_IN_REVIEW', 'CLAIM_FILED',
  'CLAIM_AGREED', 'CLAIM_DISAGREED', 'CLAIM_WITHDRAWN',
  'CLAIM_DECIDED'`;

/**
 * Phase 6 emails: reviews (ADR-0030: invited, received) and the admin
 * area's decisions (ADR-0031: handoff decided; listing, message or review
 * removed). Widens the kinds email jobs may have; the list mirrors
 * EMAIL_KINDS in libs/contracts.
 */
export class NotificationsTrustEmails1764000000000 implements MigrationInterface {
  name = 'NotificationsTrustEmails1764000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE email_jobs
         DROP CONSTRAINT email_jobs_kind_check,
         ADD CONSTRAINT email_jobs_kind_check CHECK (kind IN (` +
        BEFORE +
        `, 'REVIEW_INVITED', 'REVIEW_RECEIVED', 'HANDOFF_DECIDED',
           'LISTING_REMOVED', 'MESSAGE_REMOVED', 'REVIEW_REMOVED'))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM email_jobs WHERE kind IN ('REVIEW_INVITED',
         'REVIEW_RECEIVED', 'HANDOFF_DECIDED', 'LISTING_REMOVED',
         'MESSAGE_REMOVED', 'REVIEW_REMOVED')`,
    );
    await queryRunner.query(
      `ALTER TABLE email_jobs
         DROP CONSTRAINT email_jobs_kind_check,
         ADD CONSTRAINT email_jobs_kind_check CHECK (kind IN (` +
        BEFORE +
        `))`,
    );
  }
}
