import { DeviceManagementModule } from './modules/device-management/device-management.module.js';
import { RegistryModule } from './modules/registry/registry.module.js';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  imports: [RegistryModule, DeviceManagementModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
