import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { recordAdminAction } from './admin-actions';

/**
 * `nx run identity:make-admin -- --email <address>` (ADR-0031): the only
 * way anyone becomes an admin. The role reaches their token at its next
 * refresh (≤15 minutes) or sign-in.
 */
export function makeAdmin(
  dataSource: DataSource,
  _config: ConfigService,
  argv: string[] = process.argv.slice(3),
): Promise<string> {
  return setRole(dataSource, argv, 'ADMIN');
}

/**
 * `nx run identity:remove-admin -- --email <address>`: back to an ordinary
 * user. Their sessions are signed out, so the role is gone from their
 * tokens within 15 minutes at most.
 */
export function removeAdmin(
  dataSource: DataSource,
  _config: ConfigService,
  argv: string[] = process.argv.slice(3),
): Promise<string> {
  return setRole(dataSource, argv, 'USER');
}

async function setRole(
  dataSource: DataSource,
  argv: string[],
  role: 'ADMIN' | 'USER',
): Promise<string> {
  const email = argValue(argv, '--email');
  if (!email || !email.includes('@')) {
    throw new Error(
      `Usage: ${role === 'ADMIN' ? 'make' : 'remove'}-admin --email <address>`,
    );
  }
  return dataSource.transaction(async (tx) => {
    const [user]: Array<{ id: string; role: string }> = await tx.query(
      `SELECT id, role FROM users
        WHERE lower(email) = lower($1) AND deleted_at IS NULL FOR UPDATE`,
      [email],
    );
    // Never echo the address: the output may end up in logs.
    if (!user) throw new Error('No live account has that email');
    if (user.role === role) return `Account ${user.id} is already ${role}`;
    await tx.query(
      `UPDATE users SET role = $2, updated_at = now() WHERE id = $1`,
      [user.id, role],
    );
    if (role === 'USER') {
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = now()
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [user.id],
      );
    }
    await recordAdminAction(tx, {
      adminId: null,
      action: role === 'ADMIN' ? 'MAKE_ADMIN' : 'REMOVE_ADMIN',
      targetId: user.id,
      note: null,
    });
    return `Account ${user.id} is now ${role}`;
  });
}

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i >= 0) return argv[i + 1];
  const inline = argv.find((a) => a.startsWith(`${name}=`));
  return inline?.slice(name.length + 1);
}
