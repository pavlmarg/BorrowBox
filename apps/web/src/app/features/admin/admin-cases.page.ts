import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import type { AdminCaseKind } from '../../api/models';
import { AthensPeriodPipe } from '../bookings/athens.pipes';
import { StatusChip } from '../bookings/status-chip';
import { AdminStore } from './admin.store';

/**
 * `/admin/cases?kind=REVIEW|DISPUTE`: handoffs nobody could confirm, or
 * disputed damage claims, oldest first: work through them from the top.
 */
@Component({
  selector: 'bb-admin-cases',
  imports: [TranslocoDirective, RouterLink, AthensPeriodPipe, StatusChip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <div class="kinds" role="group" [attr.aria-label]="t('admin.nav.cases')">
        <a
          routerLink="/admin/cases"
          [queryParams]="{ kind: 'REVIEW' }"
          [class.active]="current() === 'REVIEW'"
          >{{ t('admin.counts.inReview') }}</a
        >
        <a
          routerLink="/admin/cases"
          [queryParams]="{ kind: 'DISPUTE' }"
          [class.active]="current() === 'DISPUTE'"
          >{{ t('admin.counts.disputes') }}</a
        >
      </div>

      @if (store.error(); as e) {
        @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
          <p class="problem" role="alert">{{ t(e.key) }}</p>
        }
      } @else if (store.loading()) {
        <p class="muted">{{ t('admin.loading') }}</p>
      } @else if (store.cases().length === 0) {
        <p class="muted">{{ t('admin.cases.none') }}</p>
      } @else {
        <ul class="list">
          @for (b of store.cases(); track b.id) {
            <li>
              <a [routerLink]="['/admin/cases', b.id]">
                <span class="title">{{ b.itemTitle }}</span>
                <span class="people">
                  {{
                    t('admin.cases.people', {
                      renter: b.renter.displayName ?? t('reviews.formerMember'),
                      lender: b.lender.displayName ?? t('reviews.formerMember'),
                    })
                  }}
                </span>
                <span class="when">{{ b | athensPeriod }}</span>
                <span class="state">
                  <bb-status-chip [status]="b.status" />
                  @if (b.handoff.review; as r) {
                    {{ t('admin.reviewReason.' + r) }}
                  }
                </span>
              </a>
            </li>
          }
        </ul>
      }
    </ng-container>
  `,
  styles: `
    .kinds {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
    }
    .kinds a {
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 999px;
      color: inherit;
      padding: 6px 14px;
      text-decoration: none;
    }
    .kinds a.active {
      background: var(--mat-sys-secondary-container);
      border-color: transparent;
    }
    .list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .list a {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      color: inherit;
      display: grid;
      gap: 4px 16px;
      grid-template-columns: 1fr auto;
      padding: 14px 4px;
      text-decoration: none;
    }
    .list a:hover .title {
      text-decoration: underline;
    }
    .title {
      font-weight: 600;
    }
    .people,
    .when {
      color: var(--mat-sys-on-surface-variant);
    }
    .state {
      align-items: center;
      display: flex;
      gap: 8px;
      grid-column: 2;
      grid-row: 1 / span 2;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .problem {
      color: var(--mat-sys-error);
    }
  `,
})
export class AdminCasesPage {
  /** From the query string. */
  readonly kind = input<string>();

  protected readonly store = inject(AdminStore);
  protected readonly current = computed((): AdminCaseKind =>
    this.kind() === 'DISPUTE' ? 'DISPUTE' : 'REVIEW',
  );

  constructor() {
    effect(() => {
      const kind = this.current();
      untracked(() => void this.store.loadCases(kind));
    });
  }
}
