import type { EntityManager } from 'typeorm';

/**
 * The audit trail of Identity's admin actions (ADR-0031), written in the
 * transaction of the change itself. `adminId` null: a command on the server.
 */
export async function recordAdminAction(
  tx: EntityManager,
  action: {
    adminId: string | null;
    action: string;
    targetId: string;
    note: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO admin_actions (admin_id, action, target_id, note)
     VALUES ($1, $2, $3, $4)`,
    [action.adminId, action.action, action.targetId, action.note],
  );
}
