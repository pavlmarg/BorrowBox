import {
  ChangeDetectionStrategy,
  Component,
  computed,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatRadioModule } from '@angular/material/radio';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ITEM_REPORT_DETAILS_MAX_LENGTH,
  ITEM_REPORT_REASONS,
  hasContactDetails,
} from '@borrowbox/contracts';
import type { ReportItemBody, ItemReportReason } from '../../api/models';

/**
 * Asks why a listing is reported (ADR-0031), with optional words for the
 * team; closes with the report, or undefined.
 */
@Component({
  selector: 'bb-report-item-dialog',
  imports: [
    FormsModule,
    TranslocoDirective,
    MatButtonModule,
    MatDialogModule,
    MatRadioModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <h2 mat-dialog-title id="bb-report-item-title">
        {{ t('item.report.title') }}
      </h2>
      <mat-dialog-content>
        <p class="muted">{{ t('item.report.intro') }}</p>
        <mat-radio-group
          class="reasons"
          aria-labelledby="bb-report-item-title"
          [ngModel]="reason()"
          (ngModelChange)="reason.set($event)"
        >
          @for (r of reasons; track r) {
            <mat-radio-button [value]="r">{{
              t('item.report.reasons.' + r)
            }}</mat-radio-button>
          }
        </mat-radio-group>
        <label class="label" for="bb-report-details">{{
          t('item.report.details')
        }}</label>
        <textarea
          id="bb-report-details"
          rows="3"
          [maxLength]="detailsMax"
          [value]="details()"
          (input)="details.set($any($event.target).value)"
        ></textarea>
        @if (contacts()) {
          <p class="problem">{{ t('item.report.noContacts') }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>
          {{ t('chat.report.cancel') }}
        </button>
        <button
          mat-flat-button
          type="button"
          [disabled]="!result()"
          [mat-dialog-close]="result()"
        >
          {{ t('chat.report.send') }}
        </button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styles: `
    .muted {
      color: var(--mat-sys-on-surface-variant);
      margin: 0 0 8px;
    }
    .reasons {
      display: flex;
      flex-direction: column;
    }
    .label {
      display: block;
      font-weight: 600;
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
    .problem {
      color: var(--mat-sys-error);
      margin: 4px 0 0;
    }
  `,
})
export class ReportItemDialog {
  protected readonly reasons = ITEM_REPORT_REASONS;
  protected readonly detailsMax = ITEM_REPORT_DETAILS_MAX_LENGTH;
  protected readonly reason = signal<ItemReportReason | null>(null);
  protected readonly details = signal('');
  protected readonly contacts = computed(() =>
    hasContactDetails(this.details()),
  );
  /** The report to send, or null while it can't be sent. */
  protected readonly result = computed((): ReportItemBody | null => {
    const reason = this.reason();
    if (!reason || this.contacts()) return null;
    const details = this.details().trim();
    return details ? { reason, details } : { reason };
  });
}
