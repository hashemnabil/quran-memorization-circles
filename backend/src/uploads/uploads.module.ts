import { Global, Module } from '@nestjs/common';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';
import { SchoolMediaStorage } from './school-storage.service';

/** Global so the settings module can reuse it for the school logo. */
@Global()
@Module({
  controllers: [UploadsController],
  providers: [UploadsService, SchoolMediaStorage],
  exports: [UploadsService, SchoolMediaStorage],
})
export class UploadsModule {}
