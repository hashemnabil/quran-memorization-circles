import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { SchoolContentController } from './school-content.controller';
import { SchoolMediaController } from './school-media.controller';
import { SchoolAdmissionsController } from './school-admissions.controller';
import { SchoolCmsController } from './school-cms.controller';
import { SchoolDonationsController } from './school-donations.controller';

@Module({
  controllers: [SettingsController, SchoolContentController, SchoolMediaController, SchoolAdmissionsController, SchoolCmsController, SchoolDonationsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
