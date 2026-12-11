import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 (ADR-0030, ADR-0031):
 * - items an admin removed (`REMOVED`: hidden and frozen, the lender may
 *   only delete it; restoring puts it back to `PAUSED`);
 * - suspensions in force, hiding the person's items (newest event wins;
 *   a table of its own, as the event may come before Catalog knows the
 *   name), and lenders' stars as Bookings last announced them;
 * - reports on listings, and `admin_actions`, the audit trail of Catalog's
 *   admin decisions.
 */
export class CatalogTrust1764000000000 implements MigrationInterface {
  name = 'CatalogTrust1764000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE items
        DROP CONSTRAINT items_status_check,
        ADD CONSTRAINT items_status_check
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'DELETED', 'REMOVED')),
        ADD COLUMN removed_at timestamptz
    `);

    await queryRunner.query(`
      ALTER TABLE lenders
        ADD COLUMN rating_count          integer     NOT NULL DEFAULT 0
                                         CHECK (rating_count >= 0),
        ADD COLUMN rating_total          integer     NOT NULL DEFAULT 0
                                         CHECK (rating_total >= 0),
        -- occurredAt of the review event the stars came from (newest wins).
        ADD COLUMN rating_updated_at     timestamptz
    `);

    await queryRunner.query(`
      CREATE TABLE lender_suspensions (
        user_id    uuid        PRIMARY KEY,
        suspended  boolean     NOT NULL,
        -- Null: until lifted.
        until      timestamptz,
        -- occurredAt of the event this came from (newest wins).
        changed_at timestamptz NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE item_reports (
        item_id     uuid        NOT NULL REFERENCES items (id) ON DELETE CASCADE,
        reporter_id uuid        NOT NULL,
        reason      text        NOT NULL CHECK (reason IN (
                      'PROHIBITED', 'SCAM', 'MISLEADING', 'OFFENSIVE', 'OTHER')),
        details     text        CHECK (char_length(details) BETWEEN 1 AND 500),
        created_at  timestamptz NOT NULL DEFAULT now(),
        resolved_at timestamptz,
        resolution  text        CHECK (resolution IN ('DISMISS', 'REMOVE')),
        PRIMARY KEY (item_id, reporter_id),
        CHECK ((resolved_at IS NULL) = (resolution IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX item_reports_open_idx ON item_reports (created_at)
        WHERE resolved_at IS NULL`);
    await queryRunner.query(
      `CREATE INDEX item_reports_reporter_idx ON item_reports (reporter_id)`,
    );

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
    await queryRunner.query(`DROP TABLE item_reports`);
    await queryRunner.query(`DROP TABLE lender_suspensions`);
    await queryRunner.query(`
      ALTER TABLE lenders
        DROP COLUMN rating_updated_at, DROP COLUMN rating_total,
        DROP COLUMN rating_count`);
    await queryRunner.query(
      `UPDATE items SET status = 'PAUSED' WHERE status = 'REMOVED'`,
    );
    await queryRunner.query(`
      ALTER TABLE items
        DROP COLUMN removed_at,
        DROP CONSTRAINT items_status_check,
        ADD CONSTRAINT items_status_check
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'DELETED'))`);
  }
}
