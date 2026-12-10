import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language';
import { AthensPeriodPipe } from '../bookings/athens.pipes';
import { StatusChip } from '../bookings/status-chip';
import type { AdminError } from './admin-errors';
import { AdminStore } from './admin.store';
import { openDecision } from './decision.dialog';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/admin/people`: find someone by email or id (sent in the body, never
 * the URL), see their account, recent bookings and how often they were
 * reported, and suspend them or lift a suspension (ADR-0031).
 */
@Component({
  selector: 'bb-admin-people',
  imports: [
    DatePipe,
    TranslocoDirective,
    MatButtonModule,
    RouterLink,
    AthensPeriodPipe,
    StatusChip,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <form class="find" (submit)="$event.preventDefault(); find()">
        <label for="bb-find">{{ t('admin.people.find') }}</label>
        <div class="row">
          <input
            id="bb-find"
            class="field"
            autocomplete="off"
            [placeholder]="t('admin.people.placeholder')"
            [value]="query()"
            (input)="query.set($any($event.target).value)"
          />
          <button
            mat-flat-button
            type="submit"
            [disabled]="!lookup() || store.loading()"
          >
            {{ t('admin.people.search') }}
          </button>
        </div>
      </form>

      @if (store.error(); as e) {
        @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
          <p class="problem" role="alert">
            {{ e.code === 'NOT_FOUND' ? t('admin.people.notFound') : t(e.key) }}
          </p>
        }
      }

      @if (store.user(); as u) {
        <section class="account">
          <h2>
            {{ u.account.displayName ?? t('reviews.formerMember') }}
            @if (u.account.role === 'ADMIN') {
              <span class="chip">{{ t('admin.people.admin') }}</span>
            }
          </h2>
          <dl class="facts">
            <div>
              <dt>{{ t('admin.people.email') }}</dt>
              <dd>{{ u.account.email ?? '—' }}</dd>
            </div>
            <div>
              <dt>{{ t('admin.people.since') }}</dt>
              <dd>
                {{
                  u.account.createdAt
                    | date: 'mediumDate' : undefined : locale()
                }}
              </dd>
            </div>
            <div>
              <dt>{{ t('admin.people.verified') }}</dt>
              <dd>
                {{ u.account.emailVerified ? '✓' : '✗' }}
                {{ t('reviews.signals.email') }} ·
                {{ u.account.idVerified ? '✓' : '✗' }}
                {{ t('reviews.signals.id') }}
              </dd>
            </div>
            <div>
              <dt>{{ t('admin.people.reportsAgainst') }}</dt>
              <dd>
                {{
                  t('admin.people.reportCounts', {
                    messages: u.messageReportsAgainst,
                    reviews: u.reviewReportsAgainst,
                  })
                }}
              </dd>
            </div>
          </dl>
          @if (!u.account.deleted) {
            <p>
              <a [routerLink]="['/users', u.account.id]">{{
                t('admin.people.profile')
              }}</a>
            </p>
          } @else {
            <p class="muted">{{ t('admin.people.deleted') }}</p>
          }

          @if (u.account.suspension; as s) {
            <div class="suspended" role="status">
              <p>
                <strong>{{ t('admin.people.suspended') }}</strong>
                {{ t('admin.suspension.reasons.' + s.reason) }} ·
                {{
                  s.until
                    ? t('admin.people.until', {
                        date: (s.until | date: 'medium' : undefined : locale()),
                      })
                    : t('admin.people.untilLifted')
                }}
              </p>
              <p class="text">{{ s.note }}</p>
              <button
                mat-stroked-button
                type="button"
                [disabled]="store.acting()"
                (click)="unsuspend(u.account.id)"
              >
                {{ t('admin.people.unsuspend') }}
              </button>
            </div>
          } @else if (!u.account.deleted && u.account.role !== 'ADMIN') {
            <button
              mat-flat-button
              type="button"
              class="danger"
              [disabled]="store.acting()"
              (click)="suspend(u.account.id)"
            >
              {{ t('admin.people.suspend') }}
            </button>
          }

          <div aria-live="assertive">
            @if (failure(); as e) {
              @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
                <p class="problem" role="alert">{{ t(e.key) }}</p>
              }
            }
          </div>

          <h3>{{ t('admin.people.bookings') }}</h3>
          @if (u.bookings.length === 0) {
            <p class="muted">{{ t('admin.people.noBookings') }}</p>
          } @else {
            <ul class="list">
              @for (b of u.bookings; track b.id) {
                <li>
                  <a [routerLink]="['/admin/cases', b.id]">{{ b.itemTitle }}</a>
                  <span class="muted">
                    {{
                      b.renter.userId === u.account.id
                        ? t('admin.side.RENTER')
                        : t('admin.side.LENDER')
                    }}
                    · {{ b | athensPeriod }}
                  </span>
                  <bb-status-chip [status]="b.status" />
                </li>
              }
            </ul>
          }
        </section>
      }
    </ng-container>
  `,
  styles: `
    .find label {
      display: block;
      font-weight: 600;
      margin-bottom: 6px;
    }
    .row {
      display: flex;
      gap: 12px;
      max-width: 560px;
    }
    .field {
      background: var(--mat-sys-surface-container-lowest);
      border: 1px solid var(--mat-sys-outline);
      border-radius: var(--bb-control-radius, 6px);
      color: var(--mat-sys-on-surface);
      flex: 1;
      font: var(--mat-sys-body-large);
      padding: 10px 12px;
    }
    .account {
      margin-top: 24px;
    }
    h2 {
      align-items: center;
      display: flex;
      font: var(--mat-sys-title-large);
      font-weight: 700;
      gap: 8px;
      margin: 0;
    }
    h3 {
      font: var(--mat-sys-title-small);
      font-weight: 700;
      margin: 24px 0 8px;
    }
    .chip {
      background: var(--mat-sys-secondary-container);
      border-radius: 999px;
      font: var(--mat-sys-label-medium);
      padding: 2px 10px;
    }
    .facts {
      display: grid;
      gap: 8px 24px;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      margin: 12px 0;
    }
    .facts dt {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .facts dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .suspended {
      background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent);
      border-radius: var(--bb-radius);
      margin: 12px 0;
      padding: 12px 16px;
    }
    .suspended p {
      margin: 0 0 8px;
    }
    .text {
      white-space: pre-wrap;
    }
    .list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .list li {
      align-items: center;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
      padding: 10px 0;
    }
    .danger {
      background: var(--mat-sys-error);
      color: var(--mat-sys-on-error);
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .problem {
      color: var(--mat-sys-error);
    }
  `,
})
export class AdminPeoplePage {
  protected readonly store = inject(AdminStore);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);
  protected readonly locale = inject(LanguageService).formatLocale;

  protected readonly query = signal('');
  protected readonly failure = signal<AdminError | null>(null);
  /** An email or an account id, or null while it's neither. */
  protected readonly lookup = computed(() => {
    const q = this.query().trim();
    if (UUID.test(q)) return { userId: q.toLowerCase() };
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) return { email: q };
    return null;
  });

  protected find(): void {
    const body = this.lookup();
    if (!body) return;
    this.failure.set(null);
    void this.store.findUser(body);
  }

  protected async suspend(userId: string): Promise<void> {
    const t = (k: string) =>
      this.transloco.translate(`admin.people.suspendDialog.${k}`);
    const result = await openDecision(this.dialog, {
      title: t('title'),
      message: t('message'),
      confirm: t('confirm'),
      danger: true,
      suspend: true,
    });
    if (!result?.reason) return;
    this.failure.set(
      await this.store.suspend(userId, {
        reason: result.reason,
        note: result.note,
        ...(result.until ? { until: result.until } : {}),
      }),
    );
  }

  protected async unsuspend(userId: string): Promise<void> {
    const t = (k: string) =>
      this.transloco.translate(`admin.people.unsuspendDialog.${k}`);
    const result = await openDecision(this.dialog, {
      title: t('title'),
      message: t('message'),
      confirm: t('confirm'),
    });
    if (!result) return;
    this.failure.set(await this.store.unsuspend(userId, result.note));
  }
}
