import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  REVIEW_REPLY_MAX_LENGTH,
  reviewTextProblem,
} from '@borrowbox/contracts';
import type { ReviewResponse } from '../../api/models';
import { LanguageService } from '../../core/i18n/language';
import { Avatar } from '../../shared/avatar/avatar';
import { Stars } from '../../shared/stars/stars';

/**
 * One review (ADR-0030): who wrote it (a "Former member" once erased), the
 * stars, which item, the text and the reviewed person's reply. `canReply`
 * opens a reply box; `canReport` shows "Report".
 */
@Component({
  selector: 'bb-review-item',
  imports: [
    DatePipe,
    RouterLink,
    TranslocoDirective,
    MatButtonModule,
    Avatar,
    Stars,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="review" *transloco="let t">
      <header class="head">
        <bb-avatar
          [size]="36"
          [photoUrl]="review().author.photo?.small ?? null"
        />
        <div class="who">
          @if (review().author.displayName; as name) {
            <a class="name" [routerLink]="['/users', review().author.userId]">{{
              name
            }}</a>
          } @else {
            <span class="name">{{ t('reviews.formerMember') }}</span>
          }
          <span class="meta">
            {{ t('reviews.as.' + review().authorRole) }} ·
            <a [routerLink]="['/items', review().itemId]">{{
              review().itemTitle
            }}</a>
            ·
            {{
              review().publishedAt ?? review().createdAt
                | date: 'mediumDate' : undefined : language.formatLocale()
            }}
          </span>
        </div>
        <bb-stars class="stars" [rating]="review().rating" />
      </header>

      @if (review().hadClaim) {
        <p class="label">{{ t('reviews.hadClaim') }}</p>
      }
      @if (review().text) {
        <p class="text">{{ review().text }}</p>
      }
      @if (!review().publishedAt) {
        <p class="hidden-note">{{ t('reviews.hiddenUntilBoth') }}</p>
      }

      @if (review().reply; as reply) {
        <div class="reply">
          <p class="reply-title">{{ t('reviews.replyTitle') }}</p>
          <p class="text">{{ reply }}</p>
        </div>
      } @else if (canReply() && review().publishedAt) {
        @if (replying()) {
          <form class="reply-form" (submit)="$event.preventDefault(); send()">
            <label class="label-text" [attr.for]="'reply-' + review().id">{{
              t('reviews.replyLabel')
            }}</label>
            <textarea
              [id]="'reply-' + review().id"
              rows="3"
              [maxLength]="replyMax"
              [value]="draft()"
              (input)="draft.set($any($event.target).value)"
            ></textarea>
            <p class="counter">{{ draft().length }} / {{ replyMax }}</p>
            @if (draftProblem(); as p) {
              <p class="problem">{{ t('reviews.text.' + p) }}</p>
            }
            <div class="buttons">
              <button
                mat-flat-button
                type="submit"
                [disabled]="busy() || !draft().trim() || !!draftProblem()"
              >
                {{ t('reviews.sendReply') }}
              </button>
              <button
                mat-button
                type="button"
                [disabled]="busy()"
                (click)="replying.set(false)"
              >
                {{ t('reviews.cancel') }}
              </button>
            </div>
          </form>
        } @else {
          <button mat-button type="button" (click)="replying.set(true)">
            {{ t('reviews.reply') }}
          </button>
        }
      }

      @if (canReport() && review().publishedAt) {
        <button
          mat-button
          type="button"
          class="report"
          [disabled]="busy()"
          (click)="report.emit()"
        >
          {{ t('reviews.reportButton') }}
        </button>
      }
    </article>
  `,
  styles: `
    .review {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      padding: 16px 0;
    }
    .head {
      align-items: center;
      display: flex;
      gap: 12px;
    }
    .who {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
    }
    .name {
      color: inherit;
      font-weight: 600;
      text-decoration: none;
    }
    a.name:hover {
      text-decoration: underline;
    }
    .meta {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
    }
    .meta a {
      color: inherit;
    }
    .label {
      background: rgb(var(--bb-line-rgb) / 0.07);
      border-radius: var(--bb-radius);
      display: inline-block;
      font: var(--mat-sys-label-medium);
      margin: 10px 0 0;
      padding: 2px 8px;
    }
    .text {
      margin: 10px 0 0;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    .hidden-note,
    .counter {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
      margin: 8px 0 0;
    }
    .reply {
      border-left: 3px solid var(--mat-sys-outline-variant);
      margin: 12px 0 0 12px;
      padding-left: 12px;
    }
    .reply-title {
      font-weight: 600;
      margin: 0;
    }
    .reply-form {
      display: flex;
      flex-direction: column;
      margin-top: 12px;
      max-width: 520px;
    }
    .label-text {
      font-weight: 600;
      margin-bottom: 6px;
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
      margin-top: 8px;
    }
    .problem {
      color: var(--mat-sys-error);
      margin: 4px 0 0;
    }
    .report {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ReviewItem {
  readonly review = input.required<ReviewResponse>();
  /** The reviewed person may reply once. */
  readonly canReply = input(false);
  readonly canReport = input(false);
  readonly busy = input(false);
  readonly replied = output<string>();
  readonly report = output<void>();

  protected readonly language = inject(LanguageService);
  protected readonly replyMax = REVIEW_REPLY_MAX_LENGTH;
  protected readonly replying = signal(false);
  protected readonly draft = signal('');
  protected readonly draftProblem = computed(() =>
    reviewTextProblem(this.draft(), REVIEW_REPLY_MAX_LENGTH),
  );

  protected send(): void {
    const text = this.draft().trim();
    if (!text || this.draftProblem()) return;
    this.replied.emit(text);
  }
}
