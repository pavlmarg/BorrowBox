import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { HandoffDecision } from '../../api/models';
import { LanguageService } from '../../core/i18n/language';
import { EurPipe } from '../../shared/format/eur.pipe';
import { formatCents } from '../../shared/format/money';
import { AthensPeriodPipe, AthensTimePipe } from '../bookings/athens.pipes';
import { StatusChip } from '../bookings/status-chip';
import type { AdminError } from './admin-errors';
import { AdminStore } from './admin.store';
import { openDecision } from './decision.dialog';

/**
 * `/admin/cases/:id`: everything needed to decide a case (ADR-0031): the
 * booking, both people's answers, the recorded handoffs, the claim and
 * both sides' condition photos. Opening it is logged. Decisions go through
 * the same code as the people's own actions.
 */
@Component({
  selector: 'bb-admin-case',
  imports: [
    TranslocoDirective,
    MatButtonModule,
    RouterLink,
    EurPipe,
    AthensPeriodPipe,
    AthensTimePipe,
    StatusChip,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <a
        class="back"
        routerLink="/admin/cases"
        [queryParams]="{ kind: backKind() }"
        >‹ {{ t('admin.case.back') }}</a
      >
      @if (store.case(); as c) {
        <h2>{{ c.booking.itemTitle }}</h2>
        <p class="status">
          <bb-status-chip [status]="c.booking.status" />
          @if (c.booking.handoff.review; as r) {
            {{ t('admin.reviewReason.' + r) }}
          }
        </p>

        <dl class="facts">
          <div>
            <dt>{{ t('admin.case.renter') }}</dt>
            <dd>
              <a [routerLink]="['/users', c.booking.renter.userId]">{{
                c.booking.renter.displayName ?? t('reviews.formerMember')
              }}</a>
            </dd>
          </div>
          <div>
            <dt>{{ t('admin.case.lender') }}</dt>
            <dd>
              <a [routerLink]="['/users', c.booking.lender.userId]">{{
                c.booking.lender.displayName ?? t('reviews.formerMember')
              }}</a>
            </dd>
          </div>
          <div>
            <dt>{{ t('admin.case.period') }}</dt>
            <dd>{{ c.booking | athensPeriod }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.case.rent') }}</dt>
            <dd>{{ c.booking.price.rentCents | eur }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.case.deposit') }}</dt>
            <dd>{{ c.booking.price.depositCents | eur }}</dd>
          </div>
        </dl>

        <h3>{{ t('admin.case.answers') }}</h3>
        @if (c.answers.length === 0) {
          <p class="muted">{{ t('admin.case.noAnswers') }}</p>
        } @else {
          <table class="answers">
            <thead>
              <tr>
                <th scope="col">{{ t('admin.case.phase') }}</th>
                <th scope="col">{{ t('admin.case.renter') }}</th>
                <th scope="col">{{ t('admin.case.lender') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (a of c.answers; track a.phase) {
                <tr>
                  <th scope="row">{{ t('admin.phase.' + a.phase) }}</th>
                  <td>{{ t('admin.answer.' + (a.renter ?? 'NONE')) }}</td>
                  <td>{{ t('admin.answer.' + (a.lender ?? 'NONE')) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }

        <h3>{{ t('admin.case.handoffs') }}</h3>
        @if (c.handoffs.length === 0) {
          <p class="muted">{{ t('admin.case.noHandoffs') }}</p>
        } @else {
          <ul class="plain">
            @for (h of c.handoffs; track h.phase) {
              <li>
                {{ t('admin.phase.' + h.phase) }}:
                {{ t('admin.method.' + h.method) }} ·
                {{ h.at | athensTime }}
              </li>
            }
          </ul>
        }

        @if (c.claim; as claim) {
          <h3>{{ t('admin.case.claim') }}</h3>
          <p>
            {{
              t('admin.case.claimed', {
                amount: (claim.amountCents | eur),
                status: t('admin.claimStatus.' + claim.status),
              })
            }}
          </p>
          <p class="text">{{ claim.description }}</p>
          @if (claim.reply) {
            <p class="label">{{ t('admin.case.renterReply') }}</p>
            <p class="text">{{ claim.reply }}</p>
          }
        }

        <h3>{{ t('admin.case.photos') }}</h3>
        @if (c.photos.length === 0) {
          <p class="muted">{{ t('admin.case.noPhotos') }}</p>
        } @else {
          <ul class="thumbs">
            @for (p of c.photos; track p.id) {
              @if (p.urls; as urls) {
                <li>
                  <a
                    [href]="urls.large"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <img
                      [src]="urls.thumb"
                      [alt]="
                        t('admin.case.photoAlt', {
                          who: t('admin.side.' + p.takenBy),
                          phase: t('admin.phase.' + p.phase),
                        })
                      "
                    />
                  </a>
                  <span class="caption">
                    {{ t('admin.side.' + p.takenBy) }} ·
                    {{ t('admin.phase.' + p.phase) }}
                    @if (p.takenAt) {
                      · {{ p.takenAt | athensTime }}
                    }
                  </span>
                </li>
              }
            }
          </ul>
        }

        <div class="decide">
          @switch (decisionKind()) {
            @case ('PICKUP') {
              <button
                mat-flat-button
                type="button"
                [disabled]="store.acting()"
                (click)="handoff('PICKED_UP')"
              >
                {{ t('admin.decide.PICKED_UP.button') }}
              </button>
              <button
                mat-stroked-button
                type="button"
                [disabled]="store.acting()"
                (click)="handoff('NO_HANDOFF')"
              >
                {{ t('admin.decide.NO_HANDOFF.button') }}
              </button>
            }
            @case ('RETURN') {
              <button
                mat-flat-button
                type="button"
                [disabled]="store.acting()"
                (click)="handoff('RETURNED')"
              >
                {{ t('admin.decide.RETURNED.button') }}
              </button>
            }
            @case ('DISPUTE') {
              <button
                mat-flat-button
                type="button"
                [disabled]="store.acting()"
                (click)="dispute()"
              >
                {{ t('admin.decide.dispute.button') }}
              </button>
            }
            @default {
              <p class="muted">{{ t('admin.case.nothingToDecide') }}</p>
            }
          }
        </div>
        <div aria-live="assertive">
          @if (failure(); as e) {
            @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
              <p class="problem" role="alert">{{ t(e.key) }}</p>
            }
          }
          @if (done()) {
            <p role="status">{{ t('admin.decided') }}</p>
          }
        </div>
      } @else if (store.error(); as e) {
        @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
          <p class="problem" role="alert">{{ t(e.key) }}</p>
        }
      } @else {
        <p class="muted">{{ t('admin.loading') }}</p>
      }
    </ng-container>
  `,
  styles: `
    .back {
      color: var(--mat-sys-on-surface-variant);
      display: inline-block;
      margin-bottom: 12px;
      text-decoration: none;
    }
    h2 {
      font: var(--mat-sys-title-large);
      font-weight: 700;
      margin: 0;
    }
    h3 {
      font: var(--mat-sys-title-small);
      font-weight: 700;
      margin: 24px 0 8px;
    }
    .status {
      align-items: center;
      display: flex;
      gap: 8px;
    }
    .facts {
      display: grid;
      gap: 8px 24px;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      margin: 16px 0 0;
    }
    .facts dt {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .facts dd {
      margin: 0;
    }
    .answers {
      border-collapse: collapse;
    }
    .answers th,
    .answers td {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      padding: 6px 16px 6px 0;
      text-align: left;
    }
    .plain {
      margin: 0;
      padding-left: 20px;
    }
    .text {
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    .label {
      font-weight: 600;
      margin-bottom: 0;
    }
    .thumbs {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .thumbs li {
      display: flex;
      flex-direction: column;
      gap: 4px;
      width: 120px;
    }
    .thumbs img {
      border-radius: var(--bb-radius);
      display: block;
      height: 120px;
      object-fit: cover;
      width: 120px;
    }
    .caption {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .decide {
      border-top: 1px solid var(--mat-sys-outline-variant);
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 28px;
      padding-top: 20px;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .problem {
      color: var(--mat-sys-error);
    }
  `,
})
export class AdminCasePage {
  /** From the route. */
  readonly id = input.required<string>();

  protected readonly store = inject(AdminStore);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly failure = signal<AdminError | null>(null);
  protected readonly done = signal(false);

  /** What can be decided now. */
  protected readonly decisionKind = computed(() => {
    const b = this.store.case()?.booking;
    if (!b) return null;
    if (b.status === 'DISPUTED') return 'DISPUTE';
    if (b.handoff.review === 'PICKUP_UNCONFIRMED') return 'PICKUP';
    if (b.handoff.review === 'RETURN_UNCONFIRMED') return 'RETURN';
    return null;
  });
  protected readonly backKind = computed(() =>
    this.store.case()?.booking.status === 'DISPUTED' ? 'DISPUTE' : 'REVIEW',
  );

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.failure.set(null);
        this.done.set(false);
        void this.store.loadCase(id);
      });
    });
  }

  protected async handoff(decision: HandoffDecision): Promise<void> {
    const t = (key: string) => this.transloco.translate(key);
    const result = await openDecision(this.dialog, {
      title: t(`admin.decide.${decision}.title`),
      message: t(`admin.decide.${decision}.message`),
      confirm: t(`admin.decide.${decision}.confirm`),
      danger: decision === 'NO_HANDOFF',
    });
    if (!result) return;
    this.finish(
      await this.store.decideHandoff(this.id(), decision, result.note),
    );
  }

  protected async dispute(): Promise<void> {
    const claim = this.store.case()?.claim;
    if (!claim) return;
    const result = await openDecision(this.dialog, {
      title: this.transloco.translate('admin.decide.dispute.title'),
      message: this.transloco.translate('admin.decide.dispute.message', {
        amount: formatCents(claim.amountCents, this.language.formatLocale()),
      }),
      confirm: this.transloco.translate('admin.decide.dispute.confirm'),
      award: { maxCents: claim.amountCents },
    });
    if (!result || result.awardCents === undefined) return;
    this.finish(
      await this.store.decideDispute(this.id(), result.awardCents, result.note),
    );
  }

  private finish(error: AdminError | null): void {
    this.failure.set(error);
    this.done.set(error === null);
    if (error?.code === 'INVALID_STATE') void this.store.loadCase(this.id());
  }
}
