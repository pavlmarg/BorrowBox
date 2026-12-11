import { Module } from '@nestjs/common';
import { PhotosModule } from '../photos/photos.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** Handoffs under review, disputes, reported messages and reviews (ADR-0031). */
@Module({
  imports: [PhotosModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
