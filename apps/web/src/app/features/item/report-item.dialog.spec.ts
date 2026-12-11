import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideTransloco } from '@jsverse/transloco';
import { ReportItemDialog } from './report-item.dialog';

describe('ReportItemDialog', () => {
  it('needs a reason, and refuses contact details in the words', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
        }),
        { provide: MatDialogRef, useValue: { close: jest.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(ReportItemDialog);
    await fixture.whenStable();
    const dialog = fixture.componentInstance as unknown as {
      reason: { set(v: string): void };
      details: { set(v: string): void };
      result: () => unknown;
    };
    expect(dialog.result()).toBeNull();
    dialog.reason.set('SCAM');
    expect(dialog.result()).toEqual({ reason: 'SCAM' });
    dialog.details.set('  Asks for payment outside  ');
    expect(dialog.result()).toEqual({
      reason: 'SCAM',
      details: 'Asks for payment outside',
    });
    dialog.details.set('write to me at x@example.com');
    expect(dialog.result()).toBeNull();
  });
});
