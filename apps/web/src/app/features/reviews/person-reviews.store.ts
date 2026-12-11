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
  reviewsControllerReply,
  reviewsControllerReport,
  userReviewsControllerReviews,
  userReviewsControllerTrust,
} from '../../api/functions';
import type {
  ReportReason,
  ReviewResponse,
  TrustSignalsResponse,
} from '../../api/models';
import { errorCode, type KnownErrorCode } from '../../core/api-errors';

const PAGE = 10;

interface PersonReviewsState {
  trust: TrustSignalsResponse | null;
  reviews: ReviewResponse[];
  nextCursor: string | null;
  status: 'loading' | 'ready' | 'error';
  loadingMore: boolean;
  acting: boolean;
}

/**
 * Someone's trust signals and public reviews (ADR-0030), newest first, a
 * page at a time. Public: no sign-in needed to read them.
 */
export const PersonReviewsStore = signalStore(
  withState<PersonReviewsState>({
    trust: null,
    reviews: [],
    nextCursor: null,
    status: 'loading',
    loadingMore: false,
    acting: false,
  }),
  withProps(() => ({ _api: inject(Api), _meta: { seq: 0, userId: '' } })),
  withMethods((store) => {
    const load = async (userId: string): Promise<void> => {
      const seq = ++store._meta.seq;
      store._meta.userId = userId;
      patchState(store, {
        status: 'loading',
        trust: null,
        reviews: [],
        nextCursor: null,
      });
      try {
        const [trust, page] = await Promise.all([
          store._api.invoke(userReviewsControllerTrust, { userId }),
          store._api.invoke(userReviewsControllerReviews, {
            userId,
            limit: PAGE,
          }),
        ]);
        if (seq !== store._meta.seq) return;
        patchState(store, {
          status: 'ready',
          trust,
          reviews: page.reviews,
          nextCursor: page.nextCursor,
        });
      } catch {
        if (seq !== store._meta.seq) return;
        patchState(store, { status: 'error' });
      }
    };

    return {
      load,

      async more(): Promise<void> {
        const cursor = store.nextCursor();
        if (!cursor || store.loadingMore()) return;
        const seq = store._meta.seq;
        patchState(store, { loadingMore: true });
        try {
          const page = await store._api.invoke(userReviewsControllerReviews, {
            userId: store._meta.userId,
            cursor,
            limit: PAGE,
          });
          if (seq !== store._meta.seq) return;
          patchState(store, {
            reviews: [...store.reviews(), ...page.reviews],
            nextCursor: page.nextCursor,
          });
        } finally {
          patchState(store, { loadingMore: false });
        }
      },

      /** The reviewed person's one reply. @returns the error, or null */
      async reply(
        reviewId: string,
        reply: string,
      ): Promise<KnownErrorCode | null> {
        if (store.acting()) return null;
        patchState(store, { acting: true });
        try {
          const updated = await store._api.invoke(reviewsControllerReply, {
            reviewId,
            body: { reply },
          });
          patchState(store, {
            reviews: store
              .reviews()
              .map((r) => (r.id === reviewId ? updated : r)),
          });
          return null;
        } catch (err) {
          return errorCode(err);
        } finally {
          patchState(store, { acting: false });
        }
      },

      async report(
        reviewId: string,
        reason: ReportReason,
      ): Promise<KnownErrorCode | null> {
        if (store.acting()) return null;
        patchState(store, { acting: true });
        try {
          await store._api.invoke(reviewsControllerReport, {
            reviewId,
            body: { reason },
          });
          return null;
        } catch (err) {
          return errorCode(err);
        } finally {
          patchState(store, { acting: false });
        }
      },
    };
  }),
);

export type PersonReviewsStore = InstanceType<typeof PersonReviewsStore>;
