import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { BookingsRpc, CatalogRpc, IdentityRpc } from '@borrowbox/contracts';
import { ApiErrorResponse } from '../api.dto';
import { BookingsClient } from '../bookings/bookings.client';
import { CatalogClient } from '../catalog/catalog.client';
import { apiError } from '../http/api-error';
import { UuidParam } from '../http/params';
import { AccessToken, CorrelationId } from '../http/request-context';
import { IdentityClient } from '../identity/identity.client';
import {
  AdminCaseResponse,
  AdminCasesQuery,
  AdminCasesResponse,
  AdminCountsResponse,
  AdminItemReportsResponse,
  AdminMessageReportsResponse,
  AdminNoteOnlyBody,
  AdminRemovedItemsResponse,
  AdminReviewReportsResponse,
  AdminAccountResponse,
  AdminUserResponse,
  DecideDisputeBody,
  DecideHandoffBody,
  DecideReportBody,
  FindUserBody,
  SuspendUserBody,
} from './admin.api';
import { AdminGuard } from './admin.guard';

interface Caller {
  accessToken: string;
  correlationId: string;
}

/**
 * The admin area (ADR-0031): handoffs under review, disputes, reported
 * messages, reviews and listings, and suspensions. Admins only, signed in
 * within 30 minutes; every look at a case and every decision is audited
 * by the service that owns it.
 */
@ApiTags('admin')
@ApiBearerAuth()
@ApiResponse({
  status: 400,
  type: ApiErrorResponse,
  description: 'VALIDATION_FAILED',
})
@ApiResponse({
  status: 401,
  type: ApiErrorResponse,
  description: 'UNAUTHENTICATED',
})
@ApiResponse({
  status: 403,
  type: ApiErrorResponse,
  description: 'FORBIDDEN (not an admin), REAUTHENTICATION_REQUIRED',
})
@UseGuards(AdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly bookings: BookingsClient,
    private readonly catalog: CatalogClient,
    private readonly identity: IdentityClient,
  ) {}

  @Get('counts')
  @ApiOperation({ summary: 'How much waits in each queue' })
  @ApiOkResponse({ type: AdminCountsResponse })
  async counts(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminCountsResponse> {
    const caller = { accessToken, correlationId };
    const [bookings, items] = await Promise.all([
      this.bookings.call(BookingsRpc.adminCounts, {}, caller),
      this.catalog.call(CatalogRpc.adminItemReports, {}, caller),
    ]);
    return { ...bookings, itemReports: items.reports.length };
  }

  // --- Bookings: handoffs under review and disputes ------------------------------

  @Get('cases')
  @ApiOperation({ summary: 'Handoffs under review, or disputes; oldest first' })
  @ApiOkResponse({ type: AdminCasesResponse })
  cases(
    @Query() query: AdminCasesQuery,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminCasesResponse> {
    return this.bookings.call(
      BookingsRpc.adminCases,
      { kind: query.kind },
      { accessToken, correlationId },
    );
  }

  @Get('cases/:bookingId')
  @ApiOperation({
    summary: 'Everything needed to decide a case',
    description: 'Answers, handoffs, the claim and both sides’ photos. Logged.',
  })
  @ApiOkResponse({ type: AdminCaseResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  case(
    @UuidParam('bookingId') bookingId: string,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminCaseResponse> {
    return this.bookings.call(
      BookingsRpc.adminCase,
      { bookingId },
      { accessToken, correlationId },
    );
  }

  @Post('cases/:bookingId/handoff')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Decide a handoff nobody could confirm',
    description:
      'A pickup: PICKED_UP or NO_HANDOFF (expires, full refund). A return: RETURNED (the claim window opens).',
  })
  @ApiOkResponse({ type: AdminCaseResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (not under review any more)',
  })
  decideHandoff(
    @UuidParam('bookingId') bookingId: string,
    @Body() body: DecideHandoffBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminCaseResponse> {
    return this.bookings.call(
      BookingsRpc.adminDecideHandoff,
      { bookingId, decision: body.decision, note: body.note },
      { accessToken, correlationId },
    );
  }

  @Post('cases/:bookingId/dispute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Decide a damage claim',
    description:
      'The award goes to the lender with the rent; the rest of the deposit goes back.',
  })
  @ApiOkResponse({ type: AdminCaseResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (not disputed any more)',
  })
  decideDispute(
    @UuidParam('bookingId') bookingId: string,
    @Body() body: DecideDisputeBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminCaseResponse> {
    return this.bookings.call(
      BookingsRpc.adminDecideDispute,
      { bookingId, awardCents: body.awardCents, note: body.note },
      { accessToken, correlationId },
    );
  }

  // --- Reports -------------------------------------------------------------------

  @Get('reports/messages')
  @ApiOperation({ summary: 'Reported messages, unmasked (logged)' })
  @ApiOkResponse({ type: AdminMessageReportsResponse })
  messageReports(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminMessageReportsResponse> {
    return this.bookings.call(
      BookingsRpc.adminMessageReports,
      {},
      { accessToken, correlationId },
    );
  }

  @Post('reports/messages/:messageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Dismiss the reports, or remove the message' })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (no open reports)',
  })
  async decideMessageReport(
    @UuidParam('messageId') messageId: string,
    @Body() body: DecideReportBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.bookings.call(
      BookingsRpc.adminDecideMessageReport,
      { messageId, action: body.action, note: body.note },
      { accessToken, correlationId },
    );
  }

  @Get('reports/reviews')
  @ApiOperation({ summary: 'Reported reviews' })
  @ApiOkResponse({ type: AdminReviewReportsResponse })
  reviewReports(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminReviewReportsResponse> {
    return this.bookings.call(
      BookingsRpc.adminReviewReports,
      {},
      { accessToken, correlationId },
    );
  }

  @Post('reports/reviews/:reviewId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Dismiss the reports, or remove the review' })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (no open reports)',
  })
  async decideReviewReport(
    @UuidParam('reviewId') reviewId: string,
    @Body() body: DecideReportBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.bookings.call(
      BookingsRpc.adminDecideReviewReport,
      { reviewId, action: body.action, note: body.note },
      { accessToken, correlationId },
    );
  }

  @Get('reports/items')
  @ApiOperation({ summary: 'Reported listings' })
  @ApiOkResponse({ type: AdminItemReportsResponse })
  itemReports(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminItemReportsResponse> {
    return this.catalog.call(
      CatalogRpc.adminItemReports,
      {},
      { accessToken, correlationId },
    );
  }

  @Post('reports/items/:itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Dismiss the reports, or remove the listing',
    description: 'Removing hides it and cancels its bookings not yet started.',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (no open reports)',
  })
  async decideItemReport(
    @UuidParam('itemId') itemId: string,
    @Body() body: DecideReportBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.catalog.call(
      CatalogRpc.adminDecideItemReport,
      { itemId, action: body.action, note: body.note },
      { accessToken, correlationId },
    );
  }

  @Get('items/removed')
  @ApiOperation({ summary: 'Listings an admin removed, newest first' })
  @ApiOkResponse({ type: AdminRemovedItemsResponse })
  removedItems(
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminRemovedItemsResponse> {
    return this.catalog.call(
      CatalogRpc.adminRemovedItems,
      {},
      { accessToken, correlationId },
    );
  }

  @Post('items/:itemId/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Restore a removed listing',
    description: 'It comes back PAUSED, for its lender to publish again.',
  })
  @ApiNoContentResponse({ description: 'Restored' })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    type: ApiErrorResponse,
    description: 'INVALID_STATE (not removed)',
  })
  async restoreItem(
    @UuidParam('itemId') itemId: string,
    @Body() body: AdminNoteOnlyBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<void> {
    await this.catalog.call(
      CatalogRpc.adminRestoreItem,
      { itemId, note: body.note },
      { accessToken, correlationId },
    );
  }

  // --- People and suspensions ------------------------------------------------------

  @Post('users/find')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Look someone up by email or id',
    description:
      'Their account, recent bookings and how often they were reported.',
  })
  @ApiOkResponse({ type: AdminUserResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  async findUser(
    @Body() body: FindUserBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminUserResponse> {
    if (!body.email === !body.userId) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Give an email or an id',
      );
    }
    const caller = { accessToken, correlationId };
    const account = await this.identity.call(
      IdentityRpc.adminFindUser,
      body.email ? { email: body.email } : { userId: body.userId },
      caller,
    );
    return this.withBookings(account, caller);
  }

  @Post('users/:userId/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Suspend an account',
    description:
      'Signs them out and blocks sign-in until `until` or until lifted; hides their listings and cancels bookings not yet started.',
  })
  @ApiOkResponse({ type: AdminUserResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  async suspend(
    @UuidParam('userId') userId: string,
    @Body() body: SuspendUserBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminUserResponse> {
    const caller = { accessToken, correlationId };
    const account = await this.identity.call(
      IdentityRpc.adminSuspend,
      { userId, reason: body.reason, until: body.until, note: body.note },
      caller,
    );
    return this.withBookings(account, caller);
  }

  @Post('users/:userId/unsuspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lift a suspension' })
  @ApiOkResponse({ type: AdminUserResponse })
  @ApiResponse({
    status: 404,
    type: ApiErrorResponse,
    description: 'NOT_FOUND',
  })
  async unsuspend(
    @UuidParam('userId') userId: string,
    @Body() body: AdminNoteOnlyBody,
    @AccessToken() accessToken: string,
    @CorrelationId() correlationId: string,
  ): Promise<AdminUserResponse> {
    const caller = { accessToken, correlationId };
    const account = await this.identity.call(
      IdentityRpc.adminUnsuspend,
      { userId, note: body.note },
      caller,
    );
    return this.withBookings(account, caller);
  }

  private async withBookings(
    account: AdminAccountResponse,
    caller: Caller,
  ): Promise<AdminUserResponse> {
    const bookings = await this.bookings.call(
      BookingsRpc.adminUser,
      { userId: account.id },
      caller,
    );
    return {
      account,
      bookings: bookings.bookings,
      messageReportsAgainst: bookings.messageReportsAgainst,
      reviewReportsAgainst: bookings.reviewReportsAgainst,
    };
  }
}
