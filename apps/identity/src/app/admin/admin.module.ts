import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** Identity's admin area (ADR-0031): finding and suspending accounts. */
@Module({
  imports: [EmailModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
