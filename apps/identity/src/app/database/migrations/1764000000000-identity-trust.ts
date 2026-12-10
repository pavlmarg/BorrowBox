import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 (ADR-0031, ADR-0032):
 * - `users.role`: `ADMIN` only through `identity:make-admin`;
 * - `suspensions`: every suspension, kept after it's lifted (the history
 *   is in the person's export); one in force at a time;
 * - `id_verifications`: the Stripe Identity check, one row per account,
 *   with Stripe's session id and the outcome only (never the document);
 * - `admin_actions`: the audit trail of Identity's admin actions.
 */
export class IdentityTrust1764000000000 implements MigrationInterface {
  name = 'IdentityTrust1764000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'USER'
        CONSTRAINT users_role_check CHECK (role IN ('USER', 'ADMIN'))`);

    await queryRunner.query(`
      CREATE TABLE suspensions (
        id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        reason       text        NOT NULL CHECK (reason IN (
                       'FRAUD', 'ABUSE', 'SPAM', 'PROHIBITED_ITEMS', 'OTHER')),
        -- The statement of reasons the person was emailed.
        note         text        NOT NULL,
        suspended_by uuid        NOT NULL,
        created_at   timestamptz NOT NULL DEFAULT now(),
        -- Null: until an admin lifts it.
        until        timestamptz,
        lifted_at    timestamptz,
        lifted_by    uuid,
        CHECK (until IS NULL OR until > created_at)
      )
    `);
    // At most one not lifted per account (one that ran out counts as over).
    await queryRunner.query(`
      CREATE UNIQUE INDEX suspensions_one_open_idx
        ON suspensions (user_id) WHERE lifted_at IS NULL`);

    await queryRunner.query(`
      CREATE TABLE id_verifications (
        user_id      uuid        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
        -- Stripe's VerificationSession id; replaced when a check is restarted.
        session_id   text        NOT NULL UNIQUE,
        status       text        NOT NULL CHECK (status IN (
                       'PENDING', 'REQUIRES_INPUT', 'VERIFIED', 'CANCELED')),
        verified_at  timestamptz,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        CHECK ((status = 'VERIFIED') = (verified_at IS NOT NULL))
      )
    `);
    // Erasure: Stripe still holds the document until its session is
    // redacted; a sweeper retries until Stripe confirms (ADR-0032).
    await queryRunner.query(`
      CREATE TABLE id_verification_redactions (
        session_id   text        PRIMARY KEY,
        requested_at timestamptz NOT NULL DEFAULT now(),
        attempts     integer     NOT NULL DEFAULT 0,
        last_attempt timestamptz
      )
    `);

    await queryRunner.query(`
      CREATE TABLE admin_actions (
        id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        -- Null for the make-admin / remove-admin commands.
        admin_id   uuid,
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
    await queryRunner.query(`DROP TABLE id_verification_redactions`);
    await queryRunner.query(`DROP TABLE id_verifications`);
    await queryRunner.query(`DROP TABLE suspensions`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN role`);
  }
}
