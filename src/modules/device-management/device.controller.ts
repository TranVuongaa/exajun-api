import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
  applyDecorators,
  type Type,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  RegistryAuthGuard,
  type RegistryRequest,
} from '../auth/registry-auth.guard.js';
import { ErrorDto } from '../registry/dto/registry.dto.js';
import { DeviceService } from './device.service.js';
import {
  AssignmentDto,
  CompatibilityQuery,
  CompleteServiceDto,
  CreateDeviceDto,
  CreateServiceDto,
  DeviceExportQuery,
  DevicePageQuery,
  DeviceQuery,
  DeviceReasonDto,
  EditDeviceDto,
  EditServiceDto,
  ServiceQuery,
} from './dto/device.dto.js';
import {
  CompatibilityDto,
  DeviceCatalogDto,
  DeviceDocumentDto,
  DeviceHistoryDto,
  DeviceResponseDto,
  DeviceServiceDto,
  DeviceSummaryDto,
  TopologyNodeDto,
} from './dto/device-response.dto.js';
function Contract(
  summary: string,
  model: Type<unknown>,
  role = 'viewer',
  page = false,
  status = 200,
  errors: number[] = [400, 401, 403, 404, 503, 500],
) {
  return applyDecorators(
    ApiOperation({
      summary,
      description: `Minimum role: ${role}. Organization-scoped inventory records only; no physical robot execution. Development examples use npm run db:seed. Lists use stable ordering and return empty items when there are no matches.`,
    }),
    ApiExtraModels(model, ErrorDto),
    ApiResponse({
      status,
      description: 'Success',
      schema: page
        ? {
            type: 'object',
            required: ['items', 'total', 'page', 'pageSize'],
            properties: {
              items: { type: 'array', items: { $ref: getSchemaPath(model) } },
              total: { type: 'integer', minimum: 0 },
              page: { type: 'integer', minimum: 1 },
              pageSize: { type: 'integer', minimum: 1, maximum: 100 },
            },
          }
        : { $ref: getSchemaPath(model) },
    }),
    ...errors.map((status) =>
      ApiResponse({
        status,
        type: ErrorDto,
        description: (
          {
            400: 'Invalid input',
            401: 'Session required',
            403: 'Insufficient permission',
            404: 'Resource not found',
            409: 'Version, state, serial or slot conflict',
            422: 'Incompatible or unknown slot rules',
            503: 'Database unavailable',
            500: 'Unexpected error',
          } as Record<number, string>
        )[status],
      }),
    ),
  );
}
function Mutation() {
  return ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '8–128 letters, digits, underscores or hyphens. Reuse for retries of the same request; retained 24 hours.',
    schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{8,128}$' },
  });
}
@ApiTags('Device Management')
@ApiBearerAuth('session')
@ApiHeader({
  name: 'X-Organization-Id',
  required: false,
  description:
    'Organization UUID. Required for accounts belonging to multiple organizations.',
  schema: { type: 'string', format: 'uuid' },
})
@UseGuards(RegistryAuthGuard)
@Controller('api/v1')
export class DeviceController {
  constructor(private readonly service: DeviceService) {}
  @Get('devices/export')
  @ApiOperation({
    summary: 'Export filtered or selected inventory as CSV',
    description:
      'Operator role. Same filters as inventory, IDs intersect filters. Maximum 10000 rows / 1000 selected UUIDs. All matching pages exported. Formula-safe CSV.',
  })
  @ApiResponse({
    status: 200,
    description: 'CSV download',
    content: {
      'text/csv': {
        schema: { type: 'string' },
        example:
          '"Device ID","Component","Serial"\r\n"DEV-043","Force torque sensor","SN-FT-0008"\r\n',
      },
    },
    headers: {
      'Content-Disposition': {
        schema: { type: 'string' },
        description: 'attachment; filename="devices.csv"',
      },
    },
  })
  @ApiResponse({ status: 400, type: ErrorDto })
  @ApiResponse({ status: 401, type: ErrorDto })
  @ApiResponse({ status: 403, type: ErrorDto })
  @ApiResponse({ status: 413, type: ErrorDto })
  @ApiResponse({ status: 503, type: ErrorDto })
  @ApiResponse({ status: 500, type: ErrorDto })
  async export(
    @Req() r: RegistryRequest,
    @Query() q: DeviceExportQuery,
    @Res() res: Response,
  ) {
    const csv = await this.service.export(r.actor, q);
    res.type('text/csv').attachment('devices.csv').send(csv);
  }
  @Get('devices/summary')
  @Contract('summary — device management', DeviceSummaryDto, 'viewer', false)
  summary(@Req() r: RegistryRequest) {
    return this.service.summary(r.actor);
  }
  @Get('device-management/catalogs')
  @Contract('catalogs — device management', DeviceCatalogDto, 'viewer', false)
  catalogs() {
    return this.service.catalogs();
  }
  @Get('devices')
  @Contract('list — device management', DeviceResponseDto, 'viewer', true)
  list(@Req() r: RegistryRequest, @Query() q: DeviceQuery) {
    return this.service.list(r.actor, q);
  }
  @Get('devices/:id')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @Contract('device — device management', DeviceResponseDto, 'viewer', false)
  device(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.device(r.actor, id);
  }
  @Get('devices/:id/history')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @Contract('history — device management', DeviceHistoryDto, 'viewer', true)
  history(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: DevicePageQuery,
  ) {
    return this.service.history(r.actor, id, q);
  }
  @Get('devices/:id/certificates')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @Contract('documents — device management', DeviceDocumentDto, 'viewer', true)
  documents(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: DevicePageQuery,
  ) {
    return this.service.documents(r.actor, id, q);
  }
  @Get('robots/:id/topology')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @Contract('topology — device management', TopologyNodeDto, 'viewer', true)
  topology(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: DevicePageQuery,
  ) {
    return this.service.topology(r.actor, id, q);
  }
  @Get('devices/:id/compatibility')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @Contract(
    'compatibility — device management',
    CompatibilityDto,
    'viewer',
    true,
  )
  compatibility(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() q: CompatibilityQuery,
  ) {
    return this.service.compatibility(r.actor, id, q);
  }
  @Get('device-services')
  @Contract('services — device management', DeviceServiceDto, 'viewer', true)
  services(@Req() r: RegistryRequest, @Query() q: ServiceQuery) {
    return this.service.services(r.actor, q);
  }
  @Post('devices')
  @HttpCode(201)
  @Mutation()
  @Contract(
    'create — inventory record only',
    DeviceResponseDto,
    'operator',
    false,
    201,
    [400, 401, 403, 404, 409, 503, 500],
  )
  create(
    @Req() r: RegistryRequest,
    @Body() d: CreateDeviceDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.create(r.actor, d, key);
  }
  @Patch('devices/:id')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'edit — inventory record only',
    DeviceResponseDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  edit(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: EditDeviceDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.edit(r.actor, id, d, key);
  }
  @Put('devices/:id/assignment')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'assign — inventory record only',
    DeviceResponseDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 422, 503, 500],
  )
  assign(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: AssignmentDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.assign(r.actor, id, d, key);
  }
  @Delete('devices/:id/assignment')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'unassign — inventory record only',
    DeviceResponseDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  unassign(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: DeviceReasonDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.unassign(r.actor, id, d, key);
  }
  @Post('devices/:id/retire')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'retire — inventory record only',
    DeviceResponseDto,
    'administrator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  retire(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: DeviceReasonDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.retire(r.actor, id, d, key);
  }
  @Post('device-services')
  @HttpCode(201)
  @Mutation()
  @Contract(
    'schedule — inventory record only',
    DeviceServiceDto,
    'operator',
    false,
    201,
    [400, 401, 403, 404, 409, 503, 500],
  )
  schedule(
    @Req() r: RegistryRequest,
    @Body() d: CreateServiceDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.schedule(r.actor, d, key);
  }
  @Patch('device-services/:id')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'editService — inventory record only',
    DeviceServiceDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  editService(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: EditServiceDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.editService(r.actor, id, d, key);
  }
  @Post('device-services/:id/complete')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'complete — inventory record only',
    DeviceServiceDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  complete(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: CompleteServiceDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.complete(r.actor, id, d, key);
  }
  @Post('device-services/:id/cancel')
  @ApiParam({
    name: 'id',
    format: 'uuid',
    description: 'Resource UUID, not display ID.',
  })
  @HttpCode(200)
  @Mutation()
  @Contract(
    'cancel — inventory record only',
    DeviceServiceDto,
    'operator',
    false,
    200,
    [400, 401, 403, 404, 409, 503, 500],
  )
  cancel(
    @Req() r: RegistryRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() d: DeviceReasonDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.cancel(r.actor, id, d, key);
  }
}
