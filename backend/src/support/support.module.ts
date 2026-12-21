import { Module } from '@nestjs/common';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';
import { SchoolServicesController } from './school-services.controller';
import { SchoolNewsletterService } from './school-newsletter.service';

@Module({
  controllers: [SupportController, SchoolServicesController],
  providers: [SupportService, SchoolNewsletterService],
  exports: [SupportService],
})
export class SupportModule {}
