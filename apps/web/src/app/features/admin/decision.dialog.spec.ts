import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideTransloco } from '@jsverse/transloco';
import { tick } from '../../../testing/auth';
import { DecisionDialog, type DecisionDialogData } from './decision.dialog';

async function render(data: Partial<DecisionDialogData> = {}) {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
      }),
      {
        provide: MAT_DIALOG_DATA,
        useValue: { title: 'T', message: 'M', confirm: 'OK', ...data },
      },
      { provide: MatDialogRef, useValue: { close: jest.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(DecisionDialog);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const type = async (selector: string, value: string, event = 'input') => {
    const field = el.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event(event));
    await tick();
    await fixture.whenStable();
  };
  const confirm = () =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'OK',
    )!;
  const result = () =>
    (
      fixture.componentInstance as unknown as {
        result: () => unknown;
      }
    ).result();
  return { el, type, confirm, result };
}

describe('DecisionDialog', () => {
  it('needs a note of at least 10 characters', async () => {
    const { type, confirm, result } = await render();
    await type('#bb-note', ' too short ');
    expect(confirm().disabled).toBe(true);
    await type('#bb-note', '  Both sent photos of the handoff.  ');
    expect(confirm().disabled).toBe(false);
    expect(result()).toEqual({ note: 'Both sent photos of the handoff.' });
  });

  it('takes an award in euros, up to the claim', async () => {
    const { type, result } = await render({ award: { maxCents: 3000 } });
    await type('#bb-note', 'The photos show the scratch.');
    await type('#bb-award', '30,01');
    expect(result()).toBeNull();
    await type('#bb-award', '12,50');
    expect(result()).toEqual({
      note: 'The photos show the scratch.',
      awardCents: 1250,
    });
  });

  it('suspends with a reason and an optional end in the future', async () => {
    const { type, result } = await render({ suspend: true });
    await type('#bb-note', 'Repeated scam listings.');
    await type('#bb-reason', 'FRAUD', 'change');
    expect(result()).toEqual({
      note: 'Repeated scam listings.',
      reason: 'FRAUD',
    });
    await type('#bb-until', '2001-01-01');
    expect(result()).toBeNull();
    await type('#bb-until', '2099-01-01');
    expect(result()).toEqual({
      note: 'Repeated scam listings.',
      reason: 'FRAUD',
      until: '2099-01-01T00:00:00.000Z',
    });
  });
});
