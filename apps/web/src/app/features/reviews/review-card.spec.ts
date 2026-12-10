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
import type {
  BookingReviewsResponse,
  BookingViewResponse,
  ReviewResponse,
} from '../../api/models';
import { tick } from '../../../testing/auth';
import { booking } from '../../../testing/bookings';
import { ReviewCard } from './review-card';

const completed = booking({ status: 'COMPLETED', expiresAt: null });

const reviews = (
  over: Partial<BookingReviewsResponse> = {},
): BookingReviewsResponse => ({
  bookingId: 'b-1',
  canReview: true,
  mine: null,
  otherReviewed: false,
  reviewUntil: '2026-12-01T10:00:00.000Z',
  theirs: null,
  ...over,
});

const review = (over: Partial<ReviewResponse> = {}): ReviewResponse => ({
  id: 'r-1',
  bookingId: 'b-1',
  itemId: 'i-1',
  itemTitle: 'Bosch drill',
  author: { userId: 'lender-1', displayName: 'Eleni' },
  authorRole: 'LENDER',
  rating: 5,
  text: 'Careful renter',
  hadClaim: false,
  reply: null,
  repliedAt: null,
  createdAt: '2026-11-22T10:00:00.000Z',
  publishedAt: '2026-11-22T10:00:00.000Z',
  ...over,
});

async function render(shown: BookingViewResponse, reportReason?: string) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      provideTransloco({
        config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
      }),
      {
        provide: MatDialog,
        useValue: { open: () => ({ afterClosed: () => of(reportReason) }) },
      },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(ReviewCard);
  fixture.componentRef.setInput('booking', shown);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  return { el, http, settle };
}

describe('ReviewCard', () => {
  it('asks nothing before the booking is completed', async () => {
    const { el, http } = await render(booking({ status: 'PAID' }));
    http.expectNone('/api/bookings/b-1/reviews');
    expect(el.textContent?.trim()).toBe('');
  });

  it('sends stars and the trimmed words, then shows the review', async () => {
    const { el, http, settle } = await render(completed);
    http.expectOne('/api/bookings/b-1/reviews').flush(reviews());
    await settle();
    expect(el.textContent).toContain('reviews.ask.RENTER');

    const send = el.querySelector<HTMLButtonElement>(
      'form button[type=submit]',
    )!;
    expect(send.disabled).toBe(true);
    el.querySelectorAll<HTMLInputElement>(
      'input[name=rating]',
    )[3].dispatchEvent(new Event('change'));
    const text = el.querySelector<HTMLTextAreaElement>('#review-text')!;
    text.value = '  Great drill  ';
    text.dispatchEvent(new Event('input'));
    await settle();
    send.click();
    await settle();

    const post = http.expectOne(
      (r) => r.method === 'POST' && r.url === '/api/bookings/b-1/reviews',
    );
    expect(post.request.body).toEqual({ rating: 4, text: 'Great drill' });
    post.flush(
      reviews({
        canReview: false,
        mine: review({ authorRole: 'RENTER', publishedAt: null }),
      }),
    );
    await settle();
    http
      .expectOne((r) => r.method === 'GET')
      .flush(
        reviews({
          canReview: false,
          mine: review({ authorRole: 'RENTER', publishedAt: null }),
        }),
      );
    await settle();
    expect(el.querySelector('form')).toBeNull();
    expect(el.textContent).toContain('reviews.hiddenUntilBoth');
  });

  it('refuses contact details in the text', async () => {
    const { el, http, settle } = await render(completed);
    http.expectOne('/api/bookings/b-1/reviews').flush(reviews());
    await settle();
    el.querySelectorAll<HTMLInputElement>(
      'input[name=rating]',
    )[4].dispatchEvent(new Event('change'));
    const text = el.querySelector<HTMLTextAreaElement>('#review-text')!;
    text.value = 'Call me on 6912345678';
    text.dispatchEvent(new Event('input'));
    await settle();
    expect(el.textContent).toContain('reviews.text.CONTACT_DETAILS');
    expect(
      el.querySelector<HTMLButtonElement>('form button[type=submit]')!.disabled,
    ).toBe(true);
  });

  it('shows their review once public, and reports it', async () => {
    const { el, http, settle } = await render(completed, 'ABUSE');
    http.expectOne('/api/bookings/b-1/reviews').flush(
      reviews({
        canReview: false,
        mine: review({ id: 'r-0', authorRole: 'RENTER' }),
        theirs: review(),
      }),
    );
    await settle();
    expect(el.textContent).toContain('Careful renter');
    const report = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'reviews.reportButton',
    )!;
    report.click();
    await settle();
    const post = http.expectOne('/api/reviews/r-1/report');
    expect(post.request.body).toEqual({ reason: 'ABUSE' });
  });
});
