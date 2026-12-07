import { Module } from '@nestjs/common';
import { RegistryModule } from '../registry/registry.module.js';
import { DeviceController } from './device.controller.js';
import { DeviceRepository } from './device.repository.js';
import { DeviceService } from './device.service.js';
@Module({
  imports: [RegistryModule],
  controllers: [DeviceController],
  providers: [DeviceRepository, DeviceService],
})
export class DeviceManagementModule {}
