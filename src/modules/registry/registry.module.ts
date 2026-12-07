import { LocalAuthService } from '../auth/local-auth.service.js';
import { LocalAuthController } from '../auth/local-auth.controller.js';
import { Module } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { RegistryAuthGuard } from '../auth/registry-auth.guard.js';
import { RegistryController } from './registry.controller.js';
import { RegistryRepository } from './registry.repository.js';
import { RegistryService } from './registry.service.js';
@Module({
  exports: [DatabaseService, LocalAuthService, RegistryAuthGuard],
  controllers: [RegistryController, LocalAuthController],
  providers: [
    DatabaseService,
    LocalAuthService,
    RegistryAuthGuard,
    RegistryRepository,
    RegistryService,
  ],
})
export class RegistryModule {}
