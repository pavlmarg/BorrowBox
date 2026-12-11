import { inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { Api } from '../../api/api';
import {
  reviewsControllerOfBooking,
  reviewsControllerReply,
  reviewsControllerReport,
  reviewsControllerWrite,
} from '../../api/functions';
import type {
  BookingReviewsResponse,
  ReportReason,
  WriteReviewBody,
} from '../../api/models';
import {
  bookingErrorCode,
  type AnyBookingError,
} from '../bookings/booking-text';

interface BookingReviewsState {
  reviews: BookingReviewsResponse | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  acting: 'write' | 'reply' | 'report' | null;
}

/**
 * The two reviews of one completed booking (ADR-0030): the caller's own
 * (seen only by them until both wrote or the window closed) and the other's
 * about them, once public.
 */
export const BookingReviewsStore = signalStore(
  withState<BookingReviewsState>({
    reviews: null,
    status: 'idle',
    acting: null,
  }),
  withProps(() => ({ _api: inject(Api), _meta: { seq: 0 } })),
  withMethods((store) => {
    const load = async (bookingId: string, quiet = false): Promise<void> => {
      const seq = ++store._meta.seq;
      if (!quiet) patchState(store, { status: 'loading' });
      try {
        const reviews = await store._api.invoke(reviewsControllerOfBooking, {
          bookingId,
        });
        if (seq !== store._meta.seq) return;
        patchState(store, { reviews, status: 'ready' });
      } catch {
        if (seq !== store._meta.seq) return;
        if (!quiet) patchState(store, { status: 'error' });
      }
    };

    const act = async (
      acting: NonNullable<BookingReviewsState['acting']>,
      bookingId: string,
      call: () => Promise<unknown>,
    ): Promise<AnyBookingError | null> => {
      if (store.acting()) return null;
      patchState(store, { acting });
      try {
        await call();
        await load(bookingId, true);
        return null;
      } catch (err) {
        const code = bookingErrorCode(err);
        if (code === 'REVIEW_UNAVAILABLE') await load(bookingId, true);
        return code;
      } finally {
        patchState(store, { acting: null });
      }
    };

    return {
      load,

      write: (bookingId: string, body: WriteReviewBody) =>
        act('write', bookingId, () =>
          store._api.invoke(reviewsControllerWrite, { bookingId, body }),
        ),

      reply: (bookingId: string, reviewId: string, reply: string) =>
        act('reply', bookingId, () =>
          store._api.invoke(reviewsControllerReply, {
            reviewId,
            body: { reply },
          }),
        ),

      report: (bookingId: string, reviewId: string, reason: ReportReason) =>
        act('report', bookingId, () =>
          store._api.invoke(reviewsControllerReport, {
            reviewId,
            body: { reason },
          }),
        ),
    };
  }),
);

export type BookingReviewsStore = InstanceType<typeof BookingReviewsStore>;
