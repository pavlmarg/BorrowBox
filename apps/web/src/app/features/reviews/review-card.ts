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
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  REVIEW_RATING_MAX,
  REVIEW_TEXT_MAX_LENGTH,
  reviewTextProblem,
} from '@borrowbox/contracts';
import type { BookingViewResponse, ReportReason } from '../../api/models';
import { AthensTimePipe } from '../bookings/athens.pipes';
import {
  bookingErrorKey,
  otherParty,
  type AnyBookingError,
} from '../bookings/booking-text';
import { ReportDialog, type ReportDialogData } from '../chat/report.dialog';
import { BookingReviewsStore } from './booking-reviews.store';
import { ReviewItem } from './review-item';

/**
 * The booking page's reviews (ADR-0030), once the booking is completed:
 * write yours (stars and optional words, final once sent) within 14 days;
 * see theirs once both wrote or the window closed; reply once; report.
 */
@Component({
  selector: 'bb-review-card',
  imports: [TranslocoDirective, MatButtonModule, AthensTimePipe, ReviewItem],
  providers: [BookingReviewsStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (booking().status === 'COMPLETED' && store.reviews(); as r) {
      <section class="card" *transloco="let t">
        <h2>{{ t('reviews.title') }}</h2>

        @if (r.mine; as mine) {
          <h3>{{ t('reviews.yours') }}</h3>
          <bb-review-item [review]="mine" />
        } @else if (r.canReview) {
          <p>
            {{
              t('reviews.ask.' + booking().role, {
                name: name(),
                until: (r.reviewUntil | athensTime),
              })
            }}
          </p>
          <form class="form" (submit)="$event.preventDefault(); send()">
            <fieldset class="rating">
              <legend>{{ t('reviews.ratingLabel') }}</legend>
              @for (n of ratings; track n) {
                <label [class.on]="n <= rating()">
                  <input
                    type="radio"
                    name="rating"
                    [value]="n"
                    [checked]="rating() === n"
                    (change)="rating.set(n)"
                  />
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z"
                    />
                  </svg>
                  <span class="sr">{{ t('reviews.starsN', { n }) }}</span>
                </label>
              }
            </fieldset>
            <label class="label" for="review-text">{{
              t('reviews.textLabel')
            }}</label>
            <textarea
              id="review-text"
              rows="4"
              [maxLength]="textMax"
              [value]="text()"
              (input)="text.set($any($event.target).value)"
            ></textarea>
            <p class="counter">{{ text().length }} / {{ textMax }}</p>
            @if (textProblem(); as p) {
              <p class="problem">{{ t('reviews.text.' + p) }}</p>
            }
            <p class="hint">{{ t('reviews.finalHint') }}</p>
            <div class="buttons">
              <button
                mat-flat-button
                type="submit"
                [disabled]="!rating() || !!textProblem() || store.acting()"
              >
                {{ t('reviews.send') }}
              </button>
            </div>
          </form>
        } @else {
          <p class="muted">{{ t('reviews.windowClosed') }}</p>
        }

        @if (r.theirs; as theirs) {
          <h3>{{ t('reviews.theirs', { name: name() }) }}</h3>
          <bb-review-item
            [review]="theirs"
            [canReply]="true"
            [canReport]="true"
            [busy]="store.acting() !== null"
            (replied)="reply(theirs.id, $event)"
            (report)="report(theirs.id)"
          />
        } @else if (r.otherReviewed) {
          <p class="muted">{{ t('reviews.theirsHidden', { name: name() }) }}</p>
        }

        <div aria-live="assertive">
          @if (failure(); as code) {
            <p class="problem" role="alert">{{ t(errorKey(code)) }}</p>
          }
        </div>
      </section>
    }
  `,
  styles: `
    .card {
      border-top: 1px solid var(--mat-sys-outline-variant);
      margin-top: 24px;
      padding-top: 20px;
    }
    h2 {
      font: var(--mat-sys-title-medium);
      font-weight: 700;
      margin: 0 0 12px;
    }
    h3 {
      font: var(--mat-sys-title-small);
      font-weight: 700;
      margin: 16px 0 0;
    }
    p {
      margin: 0 0 8px;
    }
    .muted,
    .hint,
    .counter {
      color: var(--mat-sys-on-surface-variant);
    }
    .hint,
    .counter {
      font: var(--mat-sys-body-small);
      margin: 4px 0 0;
    }
    .form {
      display: flex;
      flex-direction: column;
      max-width: 520px;
    }
    .rating {
      border: 0;
      display: flex;
      gap: 2px;
      margin: 0 0 8px;
      padding: 0;
    }
    .rating legend {
      font: var(--mat-sys-title-small);
      font-weight: 700;
      margin-bottom: 6px;
      padding: 0;
    }
    .rating label {
      cursor: pointer;
      position: relative;
    }
    .rating input {
      opacity: 0;
      position: absolute;
    }
    .rating svg {
      fill: rgb(var(--bb-line-rgb) / 0.18);
      height: 32px;
      width: 32px;
    }
    .rating label.on svg {
      fill: var(--bb-star, #f5a623);
    }
    .rating input:focus-visible + svg {
      outline: 2px solid var(--mat-sys-primary);
      border-radius: 4px;
    }
    .sr {
      clip: rect(0 0 0 0);
      height: 1px;
      overflow: hidden;
      position: absolute;
      width: 1px;
    }
    .label {
      font: var(--mat-sys-title-small);
      font-weight: 700;
      margin: 12px 0 6px;
    }
    textarea {
      background: var(--mat-sys-surface-container-lowest);
      border: 1px solid var(--mat-sys-outline);
      border-radius: var(--bb-control-radius, 6px);
      box-sizing: border-box;
      color: var(--mat-sys-on-surface);
      font: var(--mat-sys-body-large);
      padding: 10px 12px;
      resize: vertical;
      width: 100%;
    }
    textarea:focus {
      border-color: var(--mat-sys-primary);
      outline: none;
    }
    .buttons {
      display: flex;
      gap: 12px;
      margin-top: 12px;
    }
    .problem {
      color: var(--mat-sys-error);
      margin: 4px 0 0;
    }
  `,
})
export class ReviewCard {
  readonly booking = input.required<BookingViewResponse>();

  protected readonly store = inject(BookingReviewsStore);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  protected readonly ratings = Array.from(
    { length: REVIEW_RATING_MAX },
    (_, i) => i + 1,
  );
  protected readonly textMax = REVIEW_TEXT_MAX_LENGTH;
  protected readonly errorKey = bookingErrorKey;
  protected readonly rating = signal(0);
  protected readonly text = signal('');
  protected readonly failure = signal<AnyBookingError | null>(null);
  protected readonly textProblem = computed(() =>
    reviewTextProblem(this.text(), REVIEW_TEXT_MAX_LENGTH),
  );
  protected readonly name = computed(
    () =>
      otherParty(this.booking()).displayName ??
      this.transloco.translate('reviews.formerMember'),
  );

  constructor() {
    // Loaded once the booking is completed (and again if it changes id).
    effect(() => {
      const b = this.booking();
      if (b.status !== 'COMPLETED') return;
      untracked(() => void this.store.load(b.id));
    });
  }

  protected async send(): Promise<void> {
    if (!this.rating() || this.textProblem()) return;
    const text = this.text().trim();
    this.failure.set(
      await this.store.write(this.booking().id, {
        rating: this.rating(),
        ...(text ? { text } : {}),
      }),
    );
  }

  protected async reply(reviewId: string, reply: string): Promise<void> {
    this.failure.set(
      await this.store.reply(this.booking().id, reviewId, reply),
    );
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
    const code = await this.store.report(this.booking().id, reviewId, reason);
    this.failure.set(code);
    if (!code) {
      this.snackBar.open(
        this.transloco.translate('reviews.report.done'),
        undefined,
        {
          duration: 4000,
        },
      );
    }
  }
}
