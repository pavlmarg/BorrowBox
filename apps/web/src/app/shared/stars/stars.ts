import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language';

/**
 * Stars as shown (ADR-0030): five small stars filled to the rating, the
 * rating with one decimal and, if given, the number of reviews. Read out as
 * one sentence ("4.5 out of 5, 12 reviews"). Display only: never a ranking.
 */
@Component({
  selector: 'bb-stars',
  imports: [TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="stars"
      *transloco="let t"
      role="img"
      [attr.aria-label]="
        count() === null
          ? t('reviews.stars.rating', { rating: label() })
          : t('reviews.stars.summary', { rating: label(), count: count() })
      "
    >
      <span class="row" aria-hidden="true">
        @for (fill of fills(); track $index) {
          <svg viewBox="0 0 24 24">
            <defs>
              <linearGradient [attr.id]="gradientId + $index">
                <stop
                  [attr.offset]="fill"
                  stop-color="var(--bb-star, #f5a623)"
                />
                <stop
                  [attr.offset]="fill"
                  stop-color="rgb(var(--bb-line-rgb, 0 0 0) / 0.18)"
                />
              </linearGradient>
            </defs>
            <path
              [attr.fill]="'url(#' + gradientId + $index + ')'"
              d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z"
            />
          </svg>
        }
      </span>
      @if (showNumber()) {
        <span class="number" aria-hidden="true">{{ label() }}</span>
      }
      @if (count() !== null) {
        <span class="count" aria-hidden="true">({{ count() }})</span>
      }
    </span>
  `,
  styles: `
    .stars {
      align-items: center;
      display: inline-flex;
      gap: 4px;
      white-space: nowrap;
    }
    .row {
      display: inline-flex;
    }
    svg {
      height: var(--bb-star-size, 14px);
      width: var(--bb-star-size, 14px);
    }
    .number {
      font-weight: 600;
    }
    .count {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class Stars {
  /** 1–5, one decimal for averages. */
  readonly rating = input.required<number>();
  /** How many reviews; null to leave it out (one review's own stars). */
  readonly count = input<number | null>(null);
  readonly showNumber = input(true);

  private readonly language = inject(LanguageService);
  /** Unique per instance: several lists of stars share one page. */
  protected readonly gradientId = `bb-star-${(nextId++).toString(36)}-`;

  protected readonly fills = computed(() =>
    [0, 1, 2, 3, 4].map(
      (i) =>
        `${Math.round(Math.min(1, Math.max(0, this.rating() - i)) * 100)}%`,
    ),
  );
  protected readonly label = computed(() =>
    new Intl.NumberFormat(this.language.formatLocale(), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(this.rating()),
  );
}

let nextId = 0;
