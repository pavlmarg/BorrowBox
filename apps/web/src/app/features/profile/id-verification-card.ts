import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoDirective } from '@jsverse/transloco';
import { Api } from '../../api/api';
import { idVerificationControllerStart } from '../../api/functions';
import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorBody, errorCode, errorKey } from '../../core/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { LEAVE_FOR } from '../payments/leave-for';

/**
 * Settings' ID check (ADR-0032): needed to book items with a deposit of
 * €150 or more. Stripe Identity shows its own pages (a document and a
 * selfie) and brings the person back to `/settings#verification`; Settings
 * reloads the profile then, so the status is current.
 */
@Component({
  selector: 'bb-id-verification-card',
  imports: [TranslocoDirective, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      @switch (status()) {
        @case ('VERIFIED') {
          <p class="done" role="status">✓ {{ t('idCheck.verified') }}</p>
        }
        @case ('PENDING') {
          <p role="status">{{ t('idCheck.pending') }}</p>
        }
        @case ('REQUIRES_INPUT') {
          <p role="status">{{ t('idCheck.requiresInput') }}</p>
        }
      }
      @if (status() !== 'VERIFIED') {
        @if (!emailVerified()) {
          <p class="muted">{{ t('idCheck.verifyEmailFirst') }}</p>
        }
        <button
          mat-stroked-button
          type="button"
          [disabled]="busy() || !emailVerified()"
          (click)="start()"
        >
          {{ status() === 'NONE' ? t('idCheck.start') : t('idCheck.again') }}
        </button>
        <p class="muted small">{{ t('idCheck.privacy') }}</p>
      }
      @if (failure(); as key) {
        <p class="problem" role="alert">{{ t(key) }}</p>
      }
    </ng-container>
  `,
  styles: `
    p {
      margin: 0 0 12px;
    }
    .done {
      font-weight: 600;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .small {
      font: var(--mat-sys-body-small);
      margin-top: 12px;
    }
    .problem {
      color: var(--mat-sys-error);
      margin-top: 8px;
    }
  `,
})
export class IdVerificationCard {
  private readonly api = inject(Api);
  private readonly auth = inject(AuthStore);
  private readonly leaveFor = inject(LEAVE_FOR);

  protected readonly busy = signal(false);
  /** The message to show, as a Transloco key. */
  protected readonly failure = signal<string | null>(null);
  protected readonly status = computed(
    () => this.auth.user()?.idVerification ?? 'NONE',
  );
  protected readonly emailVerified = computed(
    () => this.auth.user()?.emailVerified ?? false,
  );

  protected async start(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.failure.set(null);
    try {
      const { url } = await this.api.invoke(idVerificationControllerStart);
      // Stays busy: the page is leaving for Stripe.
      this.leaveFor(url);
    } catch (err) {
      // Stripe didn't answer, or the check is switched off here.
      const provider =
        err instanceof HttpErrorResponse &&
        apiErrorBody(err)?.code === 'PROVIDER_UNAVAILABLE';
      this.failure.set(
        provider ? 'idCheck.unavailable' : errorKey(errorCode(err)),
      );
      this.busy.set(false);
    }
  }
}
