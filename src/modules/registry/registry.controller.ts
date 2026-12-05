import {
  applyDecorators,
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
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  RegistryAuthGuard,
  type RegistryRequest,
} from '../auth/registry-auth.guard.js';
import { RegistryService } from './registry.service.js';
import * as D from './dto/registry.dto.js';
function PageResponse(
  model:
    | typeof D.CatalogDto
    | typeof D.PageDto
    | typeof D.SiteDto
    | typeof D.AuditDto
    | typeof D.RequestDto
    | typeof D.NotificationDto,
) {
  return applyDecorators(
    ApiExtraModels(model, D.PageDto),
    ApiOkResponse({
      schema: {
        allOf: [
          { $ref: getSchemaPath(D.PageDto) },
          {
            type: 'object',
            required: ['items'],
            properties: {
              items: { type: 'array', items: { $ref: getSchemaPath(model) } },
              unreadCount: {
                type: 'integer',
                description: 'Present on notification lists.',
              },
            },
          },
        ],
      },
    }),
  );
}
@ApiTags('Robot Registry')
@ApiBearerAuth('session')
@ApiHeader({
  name: 'X-Organization-Id',
  required: false,
  description:
    'Membership organization UUID. Required when the user belongs to multiple organizations.',
})
@ApiResponse({
  status: 400,
  type: D.ErrorDto,
  description: 'Invalid fields or references.',
})
@ApiResponse({
  status: 401,
  type: D.ErrorDto,
  description: 'Missing or expired database session token.',
})
@ApiResponse({
  status: 403,
  type: D.ErrorDto,
  description: 'Insufficient role or organization membership.',
})
@ApiResponse({
  status: 404,
  type: D.ErrorDto,
  description: 'Resource unavailable within the authorized organization.',
})
@ApiResponse({
  status: 409,
  type: D.ErrorDto,
  description: 'Duplicate record, stale version, or invalid state transition.',
})
@ApiResponse({
  status: 503,
  type: D.ErrorDto,
  description: 'Database, auth, or device provider unavailable.',
})
@UseGuards(RegistryAuthGuard)
@Controller('api/v1')
export class RegistryController {
  constructor(private readonly service: RegistryService) {}

  @Get('me')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read current account and organization',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.MeDto })
  me(@Req() r: RegistryRequest) {
    return this.service.me(r.actor);
  }

  @Get('registry/summary')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read counts and demo marker',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.SummaryDto })
  summary(@Req() r: RegistryRequest) {
    return this.service.summary(r.actor);
  }

  @Get('registry/search')
  @ApiOperation({ summary: 'Search robots, sites and groups' })
  @ApiOkResponse({ type: [D.SearchResultDto] })
  search(@Req() r: RegistryRequest, @Query() q: D.SearchQuery) {
    return this.service.search(r.actor, q);
  }
  @Get('robots')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Search, filter, sort and paginate inventory',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.RobotDto)
  list(@Req() r: RegistryRequest, @Query() q: D.RobotQuery) {
    return this.service.list(r.actor, q);
  }

  @Get('robots/export')
  @ApiOperation({ summary: 'Export filtered robots or selected IDs' })
  @ApiOkResponse({
    content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiResponse({
    status: 422,
    type: D.ErrorDto,
    description: 'More than 10000 rows.',
  })
  async export(
    @Req() r: RegistryRequest,
    @Query() q: D.ExportQuery,
    @Res() res: Response,
  ) {
    res
      .type('text/csv')
      .attachment('exajun-robots.csv')
      .send(await this.service.export(r.actor, q));
  }
  @Post('robots')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Register a pending robot',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 201, type: D.RobotDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  register(
    @Req() r: RegistryRequest,
    @Body() d: D.RegisterRobotDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.register(r.actor, d, key);
  }

  @Get('robots/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read identity, groups, certificate and onboarding',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RobotDto })
  robot(@Req() r: RegistryRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.robot(r.actor, id);
  }

  @Patch('robots/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Edit robot identity',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RobotDto })
  edit(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.EditRobotDto,
  ) {
    return this.service.edit(r.actor, id, d);
  }

  @Post('robots/:id/archive')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Archive robot and revoke synthetic credentials',
    description:
      'Requires administrator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RobotDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  archive(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.ReasonDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.archive(r.actor, id, d, key);
  }

  @Get('robot-models')
  @HttpCode(200)
  @ApiOperation({
    summary: 'List robot-models',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.ModelDto)
  robotmodels(@Req() r: RegistryRequest, @Query() q: D.PageQuery) {
    return this.service.catalog(r.actor, 'robot-models', q);
  }

  @Get('owners')
  @HttpCode(200)
  @ApiOperation({
    summary: 'List owners',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.CatalogDto)
  owners(@Req() r: RegistryRequest, @Query() q: D.PageQuery) {
    return this.service.catalog(r.actor, 'owners', q);
  }

  @Get('sites')
  @HttpCode(200)
  @ApiOperation({
    summary: 'List sites',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.SiteDto)
  sites(@Req() r: RegistryRequest, @Query() q: D.PageQuery) {
    return this.service.catalog(r.actor, 'sites', q);
  }

  @Get('groups')
  @HttpCode(200)
  @ApiOperation({
    summary: 'List groups and member counts',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.GroupResponseDto)
  groups(@Req() r: RegistryRequest, @Query() q: D.PageQuery) {
    return this.service.groups(r.actor, q);
  }

  @Post('groups')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Create group',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 201, type: D.GroupResponseDto })
  createGroup(@Req() r: RegistryRequest, @Body() d: D.GroupDto) {
    return this.service.createGroup(r.actor, d);
  }

  @Patch('groups/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Edit group',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.GroupResponseDto })
  editGroup(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.EditGroupDto,
  ) {
    return this.service.editGroup(r.actor, id, d);
  }

  @Delete('groups/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete empty group',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 204, description: 'Operation completed.' })
  deleteGroup(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.VersionDto,
  ) {
    return this.service.deleteGroup(r.actor, id, d.version);
  }

  @Put('robots/:id/groups')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Replace group assignments atomically',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RobotDto })
  assign(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.AssignGroupsDto,
  ) {
    return this.service.assignGroups(r.actor, id, d);
  }

  @Get('registration-requests')
  @HttpCode(200)
  @ApiOperation({
    summary: 'List registration requests',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.RequestDto)
  requests(@Req() r: RegistryRequest, @Query() q: D.RequestQuery) {
    return this.service.requests(r.actor, q);
  }

  @Post('robots/:id/registration-requests')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Resubmit rejected registration',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 201, type: D.RequestDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  async resubmit(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.VersionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return (await this.service.resubmit(r.actor, id, d.version, key))
      .registrationRequest;
  }

  @Post('registration-requests/:id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve request without implying verified identity',
    description:
      'Requires administrator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RequestDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  async approve(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.VersionDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return (
      await this.service.decideRequest(
        r.actor,
        id,
        d.version,
        true,
        undefined,
        key,
      )
    ).registrationRequest;
  }

  @Post('registration-requests/:id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject pending registration',
    description:
      'Requires administrator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RequestDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  async reject(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.ReasonDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return (
      await this.service.decideRequest(
        r.actor,
        id,
        d.version,
        false,
        d.reason,
        key,
      )
    ).registrationRequest;
  }

  @Post('robots/:id/verify-identity')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Record simulated identity verification (DEMO only)',
    description:
      'Requires administrator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.RobotDto })
  verify(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.VerifyDto,
  ) {
    return this.service.verify(r.actor, id, d);
  }

  @Get('robots/:id/credentials')
  @ApiExtraModels(D.CertificateDto, D.OperationDto)
  @ApiOperation({
    summary: 'Read public certificate metadata and latest operation',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['certificate', 'operation'],
      properties: {
        certificate: { $ref: getSchemaPath(D.CertificateDto) },
        operation: {
          allOf: [{ $ref: getSchemaPath(D.OperationDto) }],
          nullable: true,
        },
      },
    },
  })
  credentials(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.credentials(r.actor, id);
  }
  @Post('robots/:id/certificate-operations')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Queue synthetic certificate issuance or rotation',
    description:
      'Administrator, DEMO only. No real device is contacted. Poll the Location URL for completion.',
  })
  @ApiResponse({ status: 202, type: D.OperationDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    example: 'dev-certificate-001',
  })
  async certificate(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.CertificateRequestDto,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const op = await this.service.certificate(r.actor, id, d, key);
    res.setHeader('Location', `/api/v1/certificate-operations/${op.id}`);
    return op;
  }

  @Get('certificate-operations/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read persisted certificate operation',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.OperationDto })
  operation(@Req() r: RegistryRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.operation(r.actor, id);
  }

  @Get('audit-events')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read immutable audit history',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.AuditDto)
  audit(@Req() r: RegistryRequest, @Query() q: D.AuditQuery) {
    return this.service.auditEvents(r.actor, q);
  }

  @Get('notifications')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read current user notifications',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @PageResponse(D.NotificationDto)
  notifications(@Req() r: RegistryRequest, @Query() q: D.NotificationQuery) {
    return this.service.notifications(r.actor, q);
  }

  @Patch('notifications/:id')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark notification read',
    description:
      'Requires viewer or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 200, type: D.NotificationDto })
  read(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _d: D.ReadNotificationDto,
  ) {
    return this.service.readNotification(r.actor, id);
  }

  @Post('robot-imports/preview')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  @ApiOperation({
    summary: 'Validate and stage CSV without creating robots',
    description:
      'Operator or administrator. UTF-8 headers: name,serial,modelId,ownerId,siteId,tags. Maximum 1000 rows / 2 MB. Pipe-separated tags. Preview expires in 24 hours.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 201, type: D.PreviewDto })
  @ApiResponse({
    status: 413,
    type: D.ErrorDto,
    description: 'File too large.',
  })
  @ApiResponse({
    status: 422,
    type: D.ErrorDto,
    description: 'Empty file or too many rows.',
  })
  preview(
    @Req() r: RegistryRequest,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file) throw new BadRequestException('Choose a CSV file.');
    return this.service.preview(r.actor, file.buffer);
  }

  @Post('robot-imports/:id/commit')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Commit CSV preview atomically',
    description:
      'Requires operator or higher. Data is scoped to the current organization.',
  })
  @ApiResponse({ status: 201, type: D.ImportResultDto })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Unique 8..128 character key. Reuse only when retrying the same payload.',
    example: 'dev-example-001',
  })
  commit(
    @Req() r: RegistryRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() d: D.EmptyDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.service.commit(r.actor, id, key);
  }
}
