import { Module } from '@nestjs/common';
import { AdminItemsController, ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Reported listings and their removal (ADR-0031). */
@Module({
  controllers: [ReportsController, AdminItemsController],
  providers: [ReportsService],
})
export class ReportsModule {}
