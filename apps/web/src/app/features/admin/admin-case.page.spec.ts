import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';
import type { AdminCaseResponse } from '../../api/models';
import { tick } from '../../../testing/auth';
import { booking } from '../../../testing/bookings';
import { AdminCasePage } from './admin-case.page';
import { AdminStore } from './admin.store';
import type { DecisionResult } from './decision.dialog';

const { role: _r, itemBookable: _b, ...base } = booking({ status: 'PAID' });

const pickupCase = (): AdminCaseResponse => ({
  booking: {
    ...base,
    handoff: { ...base.handoff, review: 'PICKUP_UNCONFIRMED' },
  },
  answers: [{ phase: 'PICKUP', renter: 'YES', lender: null }],
  handoffs: [],
  claim: null,
  photos: [],
});

async function render(decision: DecisionResult | undefined) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      provideTransloco({
        config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
      }),
      AdminStore,
      {
        provide: MatDialog,
        useValue: { open: () => ({ afterClosed: () => of(decision) }) },
      },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AdminCasePage);
  fixture.componentRef.setInput('id', 'b-1');
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  const button = (key: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === key,
    );
  return { el, http, settle, button, store: TestBed.inject(AdminStore) };
}

describe('AdminCasePage', () => {
  it('decides a pickup with the note, and shows the answers', async () => {
    const { el, http, settle, button } = await render({
      note: 'The renter sent a photo with the item.',
    });
    http.expectOne('/api/admin/cases/b-1').flush(pickupCase());
    await settle();
    expect(el.textContent).toContain('admin.answer.YES');
    expect(el.textContent).toContain('admin.answer.NONE');
    expect(button('admin.decide.RETURNED.button')).toBeUndefined();

    button('admin.decide.PICKED_UP.button')!.click();
    await settle();
    const post = http.expectOne('/api/admin/cases/b-1/handoff');
    expect(post.request.body).toEqual({
      decision: 'PICKED_UP',
      note: 'The renter sent a photo with the item.',
    });
    const after = pickupCase();
    after.booking = {
      ...after.booking,
      status: 'PICKED_UP',
      handoff: { ...after.booking.handoff, review: null },
    };
    post.flush(after);
    await settle();
    expect(el.textContent).toContain('admin.decided');
    expect(el.textContent).toContain('admin.case.nothingToDecide');
  });

  it('sends nothing when the dialog is cancelled', async () => {
    const { http, settle, button } = await render(undefined);
    http.expectOne('/api/admin/cases/b-1').flush(pickupCase());
    await settle();
    button('admin.decide.NO_HANDOFF.button')!.click();
    await settle();
    http.expectNone('/api/admin/cases/b-1/handoff');
  });

  it('asks to sign in again when the sign-in is too old', async () => {
    const { http, settle, store } = await render(undefined);
    http
      .expectOne('/api/admin/cases/b-1')
      .flush(
        { statusCode: 403, code: 'REAUTHENTICATION_REQUIRED', message: 'x' },
        { status: 403, statusText: 'Forbidden' },
      );
    await settle();
    expect(store.reauth()).toBe(true);
  });
});
