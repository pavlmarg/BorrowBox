import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { DATA_SOURCE } from '@borrowbox/service-kit';
import {
  ID_VERIFICATION_API,
  type IdVerificationApi,
} from './id-verification-api';

const SWEEP_MS = 10 * 60 * 1000;
/** From this many failed attempts on, each failure is logged as an error. */
const ALERT_AFTER_ATTEMPTS = 10;

/**
 * Asks Stripe to delete what it collected for an erased account, or for a
 * check that was replaced (ADR-0032), retrying every 10 minutes until
 * Stripe accepts: it refuses while a check is being processed.
 */
@Injectable()
export class IdVerificationRedactor
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger('IdVerificationRedactor');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;

  constructor(
    @Inject(DATA_SOURCE) private readonly dataSource: DataSource,
    @Inject(ID_VERIFICATION_API)
    private readonly api: IdVerificationApi | null,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.api) return;
    this.timer = setInterval(() => void this.run(), SWEEP_MS);
    this.timer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** One sweep; resolves with how many sessions Stripe accepted. */
  run(): Promise<number> {
    this.running ??= this.sweep().finally(() => (this.running = null));
    return this.running;
  }

  private async sweep(): Promise<number> {
    const api = this.api;
    if (!api) return 0;
    const due: Array<{ session_id: string; attempts: number }> =
      await this.dataSource.query(
        `SELECT session_id, attempts FROM id_verification_redactions
          ORDER BY requested_at LIMIT 50`,
      );
    let done = 0;
    for (const { session_id, attempts } of due) {
      try {
        await api.redactSession(session_id);
        await this.dataSource.query(
          `DELETE FROM id_verification_redactions WHERE session_id = $1`,
          [session_id],
        );
        done++;
      } catch (err) {
        await this.dataSource.query(
          `UPDATE id_verification_redactions
              SET attempts = attempts + 1, last_attempt = now()
            WHERE session_id = $1`,
          [session_id],
        );
        const message = `Couldn't redact an ID check (attempt ${attempts + 1}): ${
          err instanceof Error ? err.message : 'unknown error'
        }`;
        if (attempts + 1 >= ALERT_AFTER_ATTEMPTS) this.logger.error(message);
        else this.logger.warn(message);
      }
    }
    return done;
  }
}
