import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';

@ApiTags('Application')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @ApiOperation({
    summary: 'Get the application greeting',
    description:
      'Public scaffold endpoint. No authentication or parameters required.',
  })
  @ApiProduces('text/html')
  @ApiOkResponse({
    description: 'Application greeting.',
    schema: { type: 'string', example: 'Hello World!' },
  })
  getHello(): string {
    return this.appService.getHello();
  }
}
