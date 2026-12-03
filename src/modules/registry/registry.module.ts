import { Module } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { RegistryAuthGuard } from '../auth/registry-auth.guard.js';
import { RegistryController } from './registry.controller.js';
import { RegistryRepository } from './registry.repository.js';
import { RegistryService } from './registry.service.js';
@Module({
  controllers: [RegistryController],
  providers: [
    DatabaseService,
    RegistryAuthGuard,
    RegistryRepository,
    RegistryService,
  ],
})
export class RegistryModule {}
