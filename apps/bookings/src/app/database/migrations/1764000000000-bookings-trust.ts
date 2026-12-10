import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 (ADR-0030, ADR-0031, ADR-0032):
 * - users: when the ID was verified, and the suspension in force (newest
 *   event wins);
 * - items may be `REMOVED` by an admin; bookings may be cancelled for it
 *   (`ITEM_REMOVED`) or for a suspension (`ACCOUNT_SUSPENDED`);
 * - messages an admin removed, and what became of each report;
 * - reviews (hidden until both wrote theirs or the window closed), one
 *   review window per completed booking, reports on reviews;
 * - `admin_actions`, the audit trail of Bookings' admin decisions.
 */
export class BookingsTrust1764000000000 implements MigrationInterface {
  name = 'BookingsTrust1764000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN id_verified_at         timestamptz,
        ADD COLUMN suspended              boolean     NOT NULL DEFAULT false,
        -- Null while suspended: until lifted.
        ADD COLUMN suspended_until        timestamptz,
        ADD COLUMN suspension_changed_at  timestamptz
    `);

    await queryRunner.query(`
      ALTER TABLE items
        DROP CONSTRAINT items_status_check,
        ADD CONSTRAINT items_status_check
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'DELETED', 'REMOVED'))
    `);

    // Mirrors BOOKING_CANCEL_REASONS & co. in libs/contracts.
    await queryRunner.query(`
      ALTER TABLE bookings
        DROP CONSTRAINT bookings_reason_check,
        ADD CONSTRAINT bookings_reason_check CHECK (reason IN (
          'LENDER', 'OVERLAP', 'RENTER', 'ITEM_DELETED', 'ACCOUNT_DELETED',
          'ITEM_REMOVED', 'ACCOUNT_SUSPENDED',
          'NO_ANSWER', 'STARTED', 'PAYMENT_TIMEOUT', 'NO_HANDOFF'))
    `);

    await queryRunner.query(`
      ALTER TABLE messages
        ADD COLUMN removed_at timestamptz,
        DROP CONSTRAINT messages_system_code_check,
        ADD CONSTRAINT messages_system_code_check CHECK (system_code IN (
          'BOOKING_REQUESTED', 'BOOKING_ACCEPTED', 'BOOKING_CONFIRMED',
          'BOOKING_PAID', 'BOOKING_DECLINED', 'BOOKING_CANCELLED',
          'BOOKING_EXPIRED', 'BOOKING_PICKED_UP', 'BOOKING_RETURNED',
          'BOOKING_COMPLETED', 'BOOKING_IN_REVIEW', 'CLAIM_FILED',
          'CLAIM_DISAGREED', 'CLAIM_RESOLVED', 'OFFER_WITHDRAWN',
          'ADMIN_DECIDED'))
    `);
    // A removed message keeps its row (the thread's order) without its text.
    await queryRunner.query(`
      ALTER TABLE messages DROP CONSTRAINT messages_text,
        ADD CONSTRAINT messages_text CHECK (
          (kind = 'TEXT' AND (deleted OR removed_at IS NOT NULL OR body IS NOT NULL))
          OR (kind <> 'TEXT' AND body IS NULL))
    `);
    await queryRunner.query(`
      ALTER TABLE message_reports
        ADD COLUMN resolved_at timestamptz,
        ADD COLUMN resolution  text CHECK (resolution IN ('DISMISS', 'REMOVE')),
        ADD CONSTRAINT message_reports_resolved
          CHECK ((resolved_at IS NULL) = (resolution IS NULL))
    `);
    await queryRunner.query(`
      CREATE INDEX message_reports_open_idx ON message_reports (created_at)
        WHERE resolved_at IS NULL`);

    // One per completed booking: until when both may review, and whether
    // the reminder went out (ADR-0030).
    await queryRunner.query(`
      CREATE TABLE review_windows (
        booking_id   uuid        PRIMARY KEY REFERENCES bookings (id) ON DELETE CASCADE,
        completed_at timestamptz NOT NULL,
        remind_at    timestamptz NOT NULL,
        closes_at    timestamptz NOT NULL,
        reminded_at  timestamptz,
        -- Set once the hidden reviews were published at the close.
        closed_at    timestamptz
      )
    `);
    await queryRunner.query(`
      CREATE INDEX review_windows_open_idx ON review_windows (closes_at)
        WHERE closed_at IS NULL`);

    await queryRunner.query(`
      CREATE TABLE reviews (
        id           uuid        PRIMARY KEY,
        booking_id   uuid        NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
        author_id    uuid        NOT NULL,
        subject_id   uuid        NOT NULL,
        author_role  text        NOT NULL CHECK (author_role IN ('RENTER', 'LENDER')),
        rating       smallint    NOT NULL CHECK (rating BETWEEN 1 AND 5),
        body         text        CHECK (char_length(body) BETWEEN 1 AND 1000),
        reply        text        CHECK (char_length(reply) BETWEEN 1 AND 500),
        replied_at   timestamptz,
        had_claim    boolean     NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        -- Null while hidden (R3).
        published_at timestamptz,
        removed_at   timestamptz,
        UNIQUE (booking_id, author_id),
        CHECK (author_id <> subject_id),
        CHECK ((reply IS NULL) = (replied_at IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX reviews_subject_idx ON reviews (subject_id, published_at DESC, id)
        WHERE published_at IS NOT NULL AND removed_at IS NULL`);
    await queryRunner.query(
      `CREATE INDEX reviews_author_idx ON reviews (author_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE review_reports (
        review_id   uuid        NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
        reporter_id uuid        NOT NULL,
        reason      text        NOT NULL
                    CHECK (reason IN ('SPAM', 'SCAM', 'ABUSE', 'OTHER')),
        created_at  timestamptz NOT NULL DEFAULT now(),
        resolved_at timestamptz,
        resolution  text CHECK (resolution IN ('DISMISS', 'REMOVE')),
        PRIMARY KEY (review_id, reporter_id),
        CHECK ((resolved_at IS NULL) = (resolution IS NULL))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE admin_actions (
        id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id   uuid        NOT NULL,
        action     text        NOT NULL,
        target_id  uuid        NOT NULL,
        note       text,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX admin_actions_target_idx ON admin_actions (target_id)`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE admin_actions`);
    await queryRunner.query(`DROP TABLE review_reports`);
    await queryRunner.query(`DROP TABLE reviews`);
    await queryRunner.query(`DROP TABLE review_windows`);
    await queryRunner.query(`DROP INDEX message_reports_open_idx`);
    await queryRunner.query(`
      ALTER TABLE message_reports
        DROP CONSTRAINT message_reports_resolved,
        DROP COLUMN resolution, DROP COLUMN resolved_at`);
    await queryRunner.query(`
      ALTER TABLE messages DROP CONSTRAINT messages_text,
        ADD CONSTRAINT messages_text CHECK (
          (kind = 'TEXT' AND (deleted OR body IS NOT NULL))
          OR (kind <> 'TEXT' AND body IS NULL))`);
    await queryRunner.query(`
      ALTER TABLE messages
        DROP CONSTRAINT messages_system_code_check,
        ADD CONSTRAINT messages_system_code_check CHECK (system_code IN (
          'BOOKING_REQUESTED', 'BOOKING_ACCEPTED', 'BOOKING_CONFIRMED',
          'BOOKING_PAID', 'BOOKING_DECLINED', 'BOOKING_CANCELLED',
          'BOOKING_EXPIRED', 'BOOKING_PICKED_UP', 'BOOKING_RETURNED',
          'BOOKING_COMPLETED', 'BOOKING_IN_REVIEW', 'CLAIM_FILED',
          'CLAIM_DISAGREED', 'CLAIM_RESOLVED', 'OFFER_WITHDRAWN')),
        DROP COLUMN removed_at`);
    await queryRunner.query(`
      ALTER TABLE bookings
        DROP CONSTRAINT bookings_reason_check,
        ADD CONSTRAINT bookings_reason_check CHECK (reason IN (
          'LENDER', 'OVERLAP', 'RENTER', 'ITEM_DELETED', 'ACCOUNT_DELETED',
          'NO_ANSWER', 'STARTED', 'PAYMENT_TIMEOUT', 'NO_HANDOFF'))`);
    await queryRunner.query(`
      ALTER TABLE items
        DROP CONSTRAINT items_status_check,
        ADD CONSTRAINT items_status_check
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'DELETED'))`);
    await queryRunner.query(`
      ALTER TABLE users
        DROP COLUMN suspension_changed_at, DROP COLUMN suspended_until,
        DROP COLUMN suspended, DROP COLUMN id_verified_at`);
  }
}
