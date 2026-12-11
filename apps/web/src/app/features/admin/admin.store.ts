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
  adminControllerCase,
  adminControllerCases,
  adminControllerCounts,
  adminControllerDecideDispute,
  adminControllerDecideHandoff,
  adminControllerDecideItemReport,
  adminControllerDecideMessageReport,
  adminControllerDecideReviewReport,
  adminControllerFindUser,
  adminControllerItemReports,
  adminControllerMessageReports,
  adminControllerRemovedItems,
  adminControllerRestoreItem,
  adminControllerReviewReports,
  adminControllerSuspend,
  adminControllerUnsuspend,
} from '../../api/functions';
import type {
  AdminBookingResponse,
  AdminCaseKind,
  AdminCaseResponse,
  AdminCountsResponse,
  AdminItemReportResponse,
  AdminMessageReportResponse,
  AdminRemovedItemResponse,
  AdminReviewReportResponse,
  AdminUserResponse,
  FindUserBody,
  HandoffDecision,
  ReportAction,
  SuspendUserBody,
} from '../../api/models';
import { adminError, type AdminError } from './admin-errors';

export type ReportKind = 'messages' | 'reviews' | 'items';

interface AdminState {
  counts: AdminCountsResponse | null;
  cases: AdminBookingResponse[];
  case: AdminCaseResponse | null;
  messageReports: AdminMessageReportResponse[];
  reviewReports: AdminReviewReportResponse[];
  itemReports: AdminItemReportResponse[];
  removedItems: AdminRemovedItemResponse[];
  user: AdminUserResponse | null;
  loading: boolean;
  /** Loading failed; the page says why. */
  error: AdminError | null;
  /** A decision is being sent: its buttons wait. */
  acting: boolean;
  /** The sign-in is older than 30 minutes (ADR-0031): sign in again. */
  reauth: boolean;
}

/**
 * The admin area's state (ADR-0031), one per visit to `/admin`. Loads and
 * decisions go through the gateway's `/admin/*`; a refusal for an old
 * sign-in shows the "sign in again" banner instead of a plain error.
 */
export const AdminStore = signalStore(
  withState<AdminState>({
    counts: null,
    cases: [],
    case: null,
    messageReports: [],
    reviewReports: [],
    itemReports: [],
    removedItems: [],
    user: null,
    loading: false,
    error: null,
    acting: false,
    reauth: false,
  }),
  withProps(() => ({ _api: inject(Api), _meta: { seq: 0 } })),
  withMethods((store) => {
    const failed = (err: unknown): AdminError => {
      const e = adminError(err);
      if (e.code === 'REAUTHENTICATION_REQUIRED') {
        patchState(store, { reauth: true });
      }
      return e;
    };

    /** Loads something; later loads win over earlier ones still running. */
    const load = async <T>(
      call: () => Promise<T>,
      apply: (value: T) => Partial<AdminState>,
    ): Promise<void> => {
      const seq = ++store._meta.seq;
      patchState(store, { loading: true, error: null });
      try {
        const value = await call();
        if (seq !== store._meta.seq) return;
        patchState(store, { ...apply(value), loading: false });
      } catch (err) {
        if (seq !== store._meta.seq) return;
        patchState(store, { loading: false, error: failed(err) });
      }
    };

    /** Sends a decision. @returns the error to show, or null when done */
    const act = async <T>(
      call: () => Promise<T>,
      apply?: (value: T) => Partial<AdminState>,
    ): Promise<AdminError | null> => {
      if (store.acting()) return null;
      patchState(store, { acting: true });
      try {
        const value = await call();
        if (apply) patchState(store, apply(value));
        return null;
      } catch (err) {
        return failed(err);
      } finally {
        patchState(store, { acting: false });
      }
    };

    const api = store._api;

    const loadReports = () =>
      load(
        () =>
          Promise.all([
            api.invoke(adminControllerMessageReports),
            api.invoke(adminControllerReviewReports),
            api.invoke(adminControllerItemReports),
            api.invoke(adminControllerRemovedItems),
          ]),
        ([messages, reviews, items, removed]) => ({
          messageReports: messages.reports,
          reviewReports: reviews.reports,
          itemReports: items.reports,
          removedItems: removed.items,
        }),
      );

    return {
      loadCounts: () =>
        load(
          () => api.invoke(adminControllerCounts),
          (counts) => ({ counts }),
        ),

      loadCases: (kind: AdminCaseKind) =>
        load(
          () => api.invoke(adminControllerCases, { kind }),
          ({ cases }) => ({ cases }),
        ),

      loadCase: (bookingId: string) => {
        patchState(store, { case: null });
        return load(
          () => api.invoke(adminControllerCase, { bookingId }),
          (c) => ({ case: c }),
        );
      },

      decideHandoff: (
        bookingId: string,
        decision: HandoffDecision,
        note: string,
      ) =>
        act(
          () =>
            api.invoke(adminControllerDecideHandoff, {
              bookingId,
              body: { decision, note },
            }),
          (c) => ({ case: c }),
        ),

      decideDispute: (bookingId: string, awardCents: number, note: string) =>
        act(
          () =>
            api.invoke(adminControllerDecideDispute, {
              bookingId,
              body: { awardCents, note },
            }),
          (c) => ({ case: c }),
        ),

      loadReports,

      decideReport: async (
        kind: ReportKind,
        id: string,
        action: ReportAction,
        note: string,
      ): Promise<AdminError | null> => {
        const body = { action, note };
        const error = await act(() =>
          kind === 'messages'
            ? api.invoke(adminControllerDecideMessageReport, {
                messageId: id,
                body,
              })
            : kind === 'reviews'
              ? api.invoke(adminControllerDecideReviewReport, {
                  reviewId: id,
                  body,
                })
              : api.invoke(adminControllerDecideItemReport, {
                  itemId: id,
                  body,
                }),
        );
        // Decided, or decided by someone else meanwhile: show what's left.
        if (!error || error.code === 'INVALID_STATE') await loadReports();
        return error;
      },

      restoreItem: async (
        itemId: string,
        note: string,
      ): Promise<AdminError | null> => {
        const error = await act(() =>
          api.invoke(adminControllerRestoreItem, { itemId, body: { note } }),
        );
        if (!error || error.code === 'INVALID_STATE') await loadReports();
        return error;
      },

      findUser: (body: FindUserBody) => {
        patchState(store, { user: null });
        return load(
          () => api.invoke(adminControllerFindUser, { body }),
          (user) => ({ user }),
        );
      },

      suspend: (userId: string, body: SuspendUserBody) =>
        act(
          () => api.invoke(adminControllerSuspend, { userId, body }),
          (user) => ({ user }),
        ),

      unsuspend: (userId: string, note: string) =>
        act(
          () =>
            api.invoke(adminControllerUnsuspend, { userId, body: { note } }),
          (user) => ({ user }),
        ),
    };
  }),
);

export type AdminStore = InstanceType<typeof AdminStore>;
