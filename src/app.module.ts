import { RegistryModule } from './modules/registry/registry.module.js';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  imports: [RegistryModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
