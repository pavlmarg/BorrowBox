import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
} from '@angular/material/dialog';
import { TranslocoDirective } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  ADMIN_NOTE_MAX_LENGTH,
  ADMIN_NOTE_MIN_LENGTH,
  SUSPENSION_REASONS,
} from '@borrowbox/contracts';
import type { SuspensionReason } from '../../api/models';
import { EurPipe } from '../../shared/format/eur.pipe';
import { parseEuroCents } from '../handoff/claim-amount';

export interface DecisionDialogData {
  /** Already translated. */
  title: string;
  message: string;
  confirm: string;
  danger?: boolean;
  /** A dispute: ask how much of the deposit goes to the lender. */
  award?: { maxCents: number };
  /** A suspension: ask why and until when. */
  suspend?: boolean;
}

export interface DecisionResult {
  note: string;
  awardCents?: number;
  reason?: SuspensionReason;
  /** ISO-8601; absent for "until lifted". */
  until?: string;
}

/**
 * Every admin decision is confirmed here, with the note it needs
 * (ADR-0031): kept in the audit trail and, where someone is affected,
 * emailed to them as the reasons for the decision.
 */
@Component({
  selector: 'bb-admin-decision-dialog',
  imports: [TranslocoDirective, MatButtonModule, MatDialogModule, EurPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <h2 mat-dialog-title>{{ data.title }}</h2>
      <mat-dialog-content>
        <p class="message">{{ data.message }}</p>

        @if (data.award; as award) {
          <label class="label" for="bb-award">{{
            t('admin.decision.award')
          }}</label>
          <input
            id="bb-award"
            class="field short"
            inputmode="decimal"
            autocomplete="off"
            [value]="award$()"
            (input)="award$.set($any($event.target).value)"
          />
          <p class="hint">
            {{ t('admin.decision.awardHint', { max: (award.maxCents | eur) }) }}
          </p>
        }

        @if (data.suspend) {
          <label class="label" for="bb-reason">{{
            t('admin.decision.reason')
          }}</label>
          <select
            id="bb-reason"
            class="field"
            [value]="reason()"
            (change)="reason.set($any($event.target).value)"
          >
            @for (r of reasons; track r) {
              <option [value]="r">
                {{ t('admin.suspension.reasons.' + r) }}
              </option>
            }
          </select>
          <label class="label" for="bb-until">{{
            t('admin.decision.until')
          }}</label>
          <input
            id="bb-until"
            class="field short"
            type="date"
            [min]="tomorrow"
            [value]="until()"
            (input)="until.set($any($event.target).value)"
          />
          <p class="hint">{{ t('admin.decision.untilHint') }}</p>
        }

        <label class="label" for="bb-note">{{
          t('admin.decision.note')
        }}</label>
        <textarea
          id="bb-note"
          class="field"
          rows="5"
          [maxLength]="noteMax"
          [value]="note()"
          (input)="note.set($any($event.target).value)"
        ></textarea>
        <p class="hint">
          {{ t('admin.decision.noteHint', { min: noteMin }) }}
          {{ note().trim().length }} / {{ noteMax }}
        </p>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" [mat-dialog-close]="undefined">
          {{ t('admin.decision.cancel') }}
        </button>
        <button
          mat-flat-button
          type="button"
          [class.danger]="data.danger"
          [disabled]="!result()"
          [mat-dialog-close]="result()"
        >
          {{ data.confirm }}
        </button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styles: `
    .message {
      margin: 0 0 12px;
    }
    .label {
      display: block;
      font-weight: 600;
      margin: 12px 0 6px;
    }
    .field {
      background: var(--mat-sys-surface-container-lowest);
      border: 1px solid var(--mat-sys-outline);
      border-radius: var(--bb-control-radius, 6px);
      box-sizing: border-box;
      color: var(--mat-sys-on-surface);
      font: var(--mat-sys-body-large);
      padding: 10px 12px;
      width: 100%;
    }
    .field.short {
      max-width: 200px;
    }
    textarea.field {
      resize: vertical;
    }
    .hint {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
      margin: 4px 0 0;
    }
    .danger {
      background: var(--mat-sys-error);
      color: var(--mat-sys-on-error);
    }
  `,
})
export class DecisionDialog {
  protected readonly data = inject<DecisionDialogData>(MAT_DIALOG_DATA);
  protected readonly reasons = SUSPENSION_REASONS;
  protected readonly noteMin = ADMIN_NOTE_MIN_LENGTH;
  protected readonly noteMax = ADMIN_NOTE_MAX_LENGTH;
  protected readonly tomorrow = new Date(Date.now() + 86_400_000)
    .toISOString()
    .slice(0, 10);

  protected readonly note = signal('');
  protected readonly award$ = signal('');
  protected readonly reason = signal<SuspensionReason>('OTHER');
  protected readonly until = signal('');

  protected readonly result = computed((): DecisionResult | null => {
    const note = this.note().trim();
    if (note.length < ADMIN_NOTE_MIN_LENGTH) return null;
    if (note.length > ADMIN_NOTE_MAX_LENGTH) return null;
    const out: DecisionResult = { note };
    if (this.data.award) {
      const cents = parseEuroCents(this.award$());
      if (cents === null || cents < 0 || cents > this.data.award.maxCents) {
        return null;
      }
      out.awardCents = cents;
    }
    if (this.data.suspend) {
      out.reason = this.reason();
      const day = this.until();
      if (day) {
        // The end of that day, Athens time is close enough: midnight UTC+2/3.
        const end = new Date(`${day}T00:00:00Z`);
        if (Number.isNaN(end.getTime()) || end.getTime() <= Date.now()) {
          return null;
        }
        out.until = end.toISOString();
      }
    }
    return out;
  });
}

/** Opens the dialog; resolves with the decision, or undefined if cancelled. */
export function openDecision(
  dialog: MatDialog,
  data: DecisionDialogData,
): Promise<DecisionResult | undefined> {
  return firstValueFrom(
    dialog
      .open<DecisionDialog, DecisionDialogData, DecisionResult | undefined>(
        DecisionDialog,
        { data, width: '480px', maxWidth: 'calc(100vw - 32px)' },
      )
      .afterClosed(),
  );
}
