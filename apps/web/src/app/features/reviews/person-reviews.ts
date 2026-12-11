import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { ReportReason } from '../../api/models';
import { errorKey } from '../../core/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { Stars } from '../../shared/stars/stars';
import { ReportDialog, type ReportDialogData } from '../chat/report.dialog';
import { PersonReviewsStore } from './person-reviews.store';
import { ReviewItem } from './review-item';

/**
 * A profile's trust signals and reviews (ADR-0030): stars and how many
 * reviews, completed rentals, verified email and ID. Signals, not a score.
 * On your own profile you can reply; signed-in visitors can report.
 */
@Component({
  selector: 'bb-person-reviews',
  imports: [TranslocoDirective, MatButtonModule, Stars, ReviewItem],
  providers: [PersonReviewsStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <section class="reviews">
        <h2>{{ t('reviews.listTitle') }}</h2>
        @if (store.trust(); as trust) {
          <ul class="signals" [attr.aria-label]="t('reviews.signals.label')">
            <li>
              @if (trust.ratingAverage !== null) {
                <bb-stars
                  [rating]="trust.ratingAverage"
                  [count]="trust.ratingCount"
                />
              } @else {
                {{ t('reviews.signals.noReviews') }}
              }
            </li>
            <li>
              {{
                t('reviews.signals.rentals', { count: trust.completedRentals })
              }}
            </li>
            @if (trust.emailVerified) {
              <li class="ok">✓ {{ t('reviews.signals.email') }}</li>
            }
            @if (trust.idVerified) {
              <li class="ok">✓ {{ t('reviews.signals.id') }}</li>
            }
          </ul>
        }
        @switch (store.status()) {
          @case ('loading') {
            <p class="muted">{{ t('reviews.loading') }}</p>
          }
          @case ('error') {
            <p class="muted">{{ t('reviews.loadFailed') }}</p>
          }
          @default {
            @if (store.reviews().length === 0) {
              <p class="muted">{{ t('reviews.none') }}</p>
            }
            @for (r of store.reviews(); track r.id) {
              <bb-review-item
                [review]="r"
                [canReply]="own()"
                [canReport]="signedIn() && !own()"
                [busy]="store.acting()"
                (replied)="reply(r.id, $event)"
                (report)="report(r.id)"
              />
            }
            @if (store.nextCursor()) {
              <button
                mat-stroked-button
                type="button"
                class="more"
                [disabled]="store.loadingMore()"
                (click)="store.more()"
              >
                {{ t('reviews.more') }}
              </button>
            }
          }
        }
      </section>
    </ng-container>
  `,
  styles: `
    :host {
      display: block;
    }
    .signals {
      color: var(--mat-sys-on-surface-variant);
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
      list-style: none;
      margin: 8px 0 8px;
      padding: 0;
    }
    .signals .ok {
      color: var(--mat-sys-on-surface);
    }
    .reviews {
      margin-top: 32px;
    }
    h2 {
      font: var(--mat-sys-title-large);
      font-weight: 700;
      margin: 0 0 4px;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .more {
      margin-top: 16px;
    }
  `,
})
export class PersonReviews {
  readonly userId = input.required<string>();
  readonly own = input(false);

  protected readonly store = inject(PersonReviewsStore);
  protected readonly signedIn = inject(AuthStore).isAuthenticated;
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  constructor() {
    effect(() => {
      const id = this.userId();
      untracked(() => void this.store.load(id));
    });
  }

  protected async reply(reviewId: string, reply: string): Promise<void> {
    const code = await this.store.reply(reviewId, reply);
    if (code) this.say(errorKey(code));
  }

  protected async report(reviewId: string): Promise<void> {
    const reason = await firstValueFrom(
      this.dialog
        .open<ReportDialog, ReportDialogData, ReportReason | undefined>(
          ReportDialog,
          {
            data: { kind: 'review' },
            width: '420px',
            maxWidth: 'calc(100vw - 32px)',
          },
        )
        .afterClosed(),
    );
    if (!reason) return;
    const code = await this.store.report(reviewId, reason);
    this.say(code ? errorKey(code) : 'reviews.report.done');
  }

  private say(key: string): void {
    this.snackBar.open(this.transloco.translate(key), undefined, {
      duration: 4000,
    });
  }
}
