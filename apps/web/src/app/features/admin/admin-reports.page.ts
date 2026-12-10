import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type OnInit,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { ReportAction } from '../../api/models';
import { LanguageService } from '../../core/i18n/language';
import { Stars } from '../../shared/stars/stars';
import type { AdminError } from './admin-errors';
import { AdminStore, type ReportKind } from './admin.store';
import { openDecision } from './decision.dialog';

/**
 * `/admin/reports`: reported messages (unmasked, the look is logged),
 * reviews and listings, each with everyone's reports; dismiss them or
 * remove what was reported. Removed listings can be restored.
 */
@Component({
  selector: 'bb-admin-reports',
  imports: [DatePipe, TranslocoDirective, MatButtonModule, RouterLink, Stars],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      @if (store.error(); as e) {
        @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
          <p class="problem" role="alert">{{ t(e.key) }}</p>
        }
      }
      <div aria-live="assertive">
        @if (failure(); as e) {
          @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
            <p class="problem" role="alert">{{ t(e.key) }}</p>
          }
        }
      </div>

      <section id="messages">
        <h2>{{ t('admin.reports.messages') }}</h2>
        @for (m of store.messageReports(); track m.messageId) {
          <article class="entry">
            <p class="meta">
              {{ m.senderName ?? t('reviews.formerMember') }} ·
              <a [routerLink]="['/items', m.itemId]">{{ m.itemTitle }}</a> ·
              {{ m.sentAt | date: 'medium' : undefined : locale() }}
            </p>
            <p class="text">{{ m.text ?? t('admin.reports.noText') }}</p>
            <p class="reasons">
              @for (r of m.reports; track r.reporterId) {
                <span class="chip">{{
                  t('chat.report.reasons.' + r.reason)
                }}</span>
              }
            </p>
            <div class="buttons">
              <button
                mat-stroked-button
                type="button"
                [disabled]="store.acting()"
                (click)="decide('messages', m.messageId, 'DISMISS')"
              >
                {{ t('admin.reports.dismiss') }}
              </button>
              <button
                mat-flat-button
                type="button"
                class="danger"
                [disabled]="store.acting()"
                (click)="decide('messages', m.messageId, 'REMOVE')"
              >
                {{ t('admin.reports.removeMessage') }}
              </button>
            </div>
          </article>
        } @empty {
          <p class="muted">{{ t('admin.reports.none') }}</p>
        }
      </section>

      <section id="reviews">
        <h2>{{ t('admin.reports.reviews') }}</h2>
        @for (r of store.reviewReports(); track r.review.id) {
          <article class="entry">
            <p class="meta">
              {{ r.review.author.displayName ?? t('reviews.formerMember') }} →
              <a [routerLink]="['/users', r.subjectId]">{{
                t('admin.reports.reviewedPerson')
              }}</a>
              ·
              <a [routerLink]="['/items', r.review.itemId]">{{
                r.review.itemTitle
              }}</a>
            </p>
            <bb-stars [rating]="r.review.rating" />
            @if (r.review.text) {
              <p class="text">{{ r.review.text }}</p>
            }
            @if (r.review.reply) {
              <p class="text reply">{{ r.review.reply }}</p>
            }
            <p class="reasons">
              @for (x of r.reports; track x.reporterId) {
                <span class="chip">{{
                  t('chat.report.reasons.' + x.reason)
                }}</span>
              }
            </p>
            <div class="buttons">
              <button
                mat-stroked-button
                type="button"
                [disabled]="store.acting()"
                (click)="decide('reviews', r.review.id, 'DISMISS')"
              >
                {{ t('admin.reports.dismiss') }}
              </button>
              <button
                mat-flat-button
                type="button"
                class="danger"
                [disabled]="store.acting()"
                (click)="decide('reviews', r.review.id, 'REMOVE')"
              >
                {{ t('admin.reports.removeReview') }}
              </button>
            </div>
          </article>
        } @empty {
          <p class="muted">{{ t('admin.reports.none') }}</p>
        }
      </section>

      <section id="items">
        <h2>{{ t('admin.reports.items') }}</h2>
        @for (r of store.itemReports(); track r.item.id) {
          <article class="entry item">
            @if (r.item.coverPhoto; as photo) {
              <img class="cover" [src]="photo.small" alt="" />
            }
            <div>
              <p class="meta">
                <a [routerLink]="['/items', r.item.id]">{{ r.item.title }}</a>
                ·
                <a [routerLink]="['/users', r.item.lenderId]">{{
                  r.item.lenderName ?? t('reviews.formerMember')
                }}</a>
                · {{ t('admin.itemStatus.' + r.item.status) }}
              </p>
              <p class="text">{{ r.item.description }}</p>
              <ul class="item-reports">
                @for (x of r.reports; track x.reporterId) {
                  <li>
                    <span class="chip">{{
                      t('item.report.reasons.' + x.reason)
                    }}</span>
                    @if (x.details) {
                      {{ x.details }}
                    }
                  </li>
                }
              </ul>
              <div class="buttons">
                <button
                  mat-stroked-button
                  type="button"
                  [disabled]="store.acting()"
                  (click)="decide('items', r.item.id, 'DISMISS')"
                >
                  {{ t('admin.reports.dismiss') }}
                </button>
                <button
                  mat-flat-button
                  type="button"
                  class="danger"
                  [disabled]="store.acting()"
                  (click)="decide('items', r.item.id, 'REMOVE')"
                >
                  {{ t('admin.reports.removeItem') }}
                </button>
              </div>
            </div>
          </article>
        } @empty {
          <p class="muted">{{ t('admin.reports.none') }}</p>
        }
      </section>

      <section id="removed">
        <h2>{{ t('admin.reports.removed') }}</h2>
        @for (i of store.removedItems(); track i.id) {
          <article class="entry row">
            <span>
              {{ i.title }} ·
              {{ i.removedAt | date: 'medium' : undefined : locale() }}
            </span>
            <button
              mat-stroked-button
              type="button"
              [disabled]="store.acting()"
              (click)="restore(i.id)"
            >
              {{ t('admin.reports.restore') }}
            </button>
          </article>
        } @empty {
          <p class="muted">{{ t('admin.reports.noneRemoved') }}</p>
        }
      </section>
    </ng-container>
  `,
  styles: `
    section {
      margin-bottom: 32px;
      scroll-margin-top: 80px;
    }
    h2 {
      font: var(--mat-sys-title-medium);
      font-weight: 700;
      margin: 0 0 8px;
    }
    .entry {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      padding: 14px 0;
    }
    .entry.item {
      display: flex;
      gap: 16px;
    }
    .entry.row {
      align-items: center;
      display: flex;
      gap: 12px;
      justify-content: space-between;
    }
    .cover {
      border-radius: var(--bb-radius);
      flex: none;
      height: 96px;
      object-fit: cover;
      width: 96px;
    }
    .meta {
      color: var(--mat-sys-on-surface-variant);
      margin: 0 0 6px;
    }
    .meta a {
      color: inherit;
    }
    .text {
      margin: 6px 0;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    .reply {
      border-left: 3px solid var(--mat-sys-outline-variant);
      padding-left: 10px;
    }
    .reasons {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 6px 0;
    }
    .chip {
      background: rgb(var(--bb-line-rgb) / 0.07);
      border-radius: 999px;
      font: var(--mat-sys-label-medium);
      padding: 2px 10px;
    }
    .item-reports {
      list-style: none;
      margin: 6px 0;
      padding: 0;
    }
    .item-reports li {
      margin-bottom: 4px;
    }
    .buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 8px;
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
export class AdminReportsPage implements OnInit {
  protected readonly store = inject(AdminStore);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);
  protected readonly locale = inject(LanguageService).formatLocale;

  protected readonly failure = signal<AdminError | null>(null);

  ngOnInit(): void {
    void this.store.loadReports();
  }

  protected async decide(
    kind: ReportKind,
    id: string,
    action: ReportAction,
  ): Promise<void> {
    const key = `admin.reportDecision.${kind}.${action}`;
    const t = (k: string) => this.transloco.translate(`${key}.${k}`);
    const result = await openDecision(this.dialog, {
      title: t('title'),
      message: t('message'),
      confirm: t('confirm'),
      danger: action === 'REMOVE',
    });
    if (!result) return;
    this.failure.set(
      await this.store.decideReport(kind, id, action, result.note),
    );
  }

  protected async restore(itemId: string): Promise<void> {
    const t = (k: string) =>
      this.transloco.translate(`admin.reportDecision.restore.${k}`);
    const result = await openDecision(this.dialog, {
      title: t('title'),
      message: t('message'),
      confirm: t('confirm'),
    });
    if (!result) return;
    this.failure.set(await this.store.restoreItem(itemId, result.note));
  }
}
