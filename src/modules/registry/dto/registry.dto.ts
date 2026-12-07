import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  OmitType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const lifecycles = ['active', 'pending', 'retired'] as const;
export type Lifecycle = (typeof lifecycles)[number];
export class PageQuery {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
  @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 6;
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  q?: string;
}
export class RobotQuery extends PageQuery {
  @ApiPropertyOptional({ enum: lifecycles })
  @IsOptional()
  @IsIn(lifecycles)
  lifecycle?: Lifecycle;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) type?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  groupId?: string;
  @ApiPropertyOptional({
    enum: ['displayId:asc', 'displayId:desc', 'name:asc', 'name:desc'],
    default: 'displayId:asc',
  })
  @IsIn(['displayId:asc', 'displayId:desc', 'name:asc', 'name:desc'])
  sort = 'displayId:asc';
}
export class ExportQuery extends RobotQuery {
  @ApiPropertyOptional({ description: 'Comma-separated UUIDs. Maximum 1000.' })
  @IsOptional()
  @IsString()
  @MaxLength(37000)
  ids?: string;
}
export class AuditQuery extends PageQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  robotId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  actorId?: string;
  @ApiPropertyOptional({ description: 'UTC ISO 8601 timestamp' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  from?: string;
  @ApiPropertyOptional({ description: 'UTC ISO 8601 timestamp' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  to?: string;
}
export class RequestQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['pending', 'approved', 'rejected'] })
  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected'])
  status?: string;
}
export class SearchQuery {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @Length(1, 100)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  q: string;
  @ApiPropertyOptional({ default: 20, maximum: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit = 20;
}
export class RegisterRobotDto {
  @ApiProperty({ example: 'EXA Arm A25', minLength: 1, maxLength: 120 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  name: string;
  @ApiProperty({ example: 'EX-ARM-025', minLength: 1, maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(1, 100)
  serial: string;
  @ApiProperty({
    format: 'uuid',
    example: '20000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  modelId: string;
  @ApiProperty({
    format: 'uuid',
    example: '30000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  ownerId: string;
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  siteId?: string | null;
  @ApiPropertyOptional({ type: [String], maxItems: 20, default: [] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tags?: string[];
}
export class VersionDto {
  @ApiProperty({ minimum: 1, example: 1 }) @IsInt() @Min(1) version: number;
}
export class EditRobotDto extends PartialType(RegisterRobotDto, {
  skipNullProperties: false,
}) {
  @ApiProperty({ minimum: 1, example: 1 }) @IsInt() @Min(1) version: number;
}
export class ReasonDto extends VersionDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 500)
  reason: string;
}
export class VerifyDto extends VersionDto {
  @ApiProperty({
    description: 'Demo evidence reference. Does not verify a real device.',
    example: 'DEMO-inspection-001',
  })
  @IsString()
  @Length(1, 500)
  evidenceReference: string;
}
export class GroupDto {
  @ApiProperty({ example: 'Assembly' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  name: string;
  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;
}
export class EditGroupDto extends PartialType(GroupDto, {
  skipNullProperties: false,
}) {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) version: number;
}
export class AssignGroupsDto extends VersionDto {
  @ApiProperty({
    type: [String],
    maxItems: 100,
    example: ['50000000-0000-4000-8000-000000000001'],
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  groupIds: string[];
}
export class CertificateRequestDto extends VersionDto {
  @ApiProperty({ enum: ['issue', 'rotate'] }) @IsIn(['issue', 'rotate']) kind:
    'issue' | 'rotate';
  @ApiPropertyOptional({
    description:
      'Public CSR only. Omitted in the synthetic demo; never send a private key.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16000)
  csr?: string;
}
export class ReadNotificationDto {
  @ApiProperty({ enum: [true] }) @IsBoolean() @IsIn([true]) read: boolean;
}
export class NotificationQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: string;
}
export class EmptyDto {}
export class SiteDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Plant 01' }) plantName: string;
  @ApiProperty({ example: 'Line A' }) lineName: string;
}
export class CatalogDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class CapabilityDto {
  @ApiProperty({ example: 'joint_motion' }) code: string;
  @ApiProperty({ example: 'Six axes (6-DOF)' }) label: string;
  @ApiPropertyOptional({ minimum: 1, example: 6 }) axes?: number;
}
export class ModelDto extends CatalogDto {
  @ApiProperty({ example: 'Industrial Arm' }) type: string;
  @ApiProperty({ type: [CapabilityDto] })
  capabilities: CapabilityDto[];
}
export class GroupResponseDto extends CatalogDto {
  @ApiProperty({ nullable: true, type: String }) description: string | null;
  @ApiProperty() version: number;
  @ApiProperty() memberCount: number;
}
export class CertificateDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Synthetic DEMO serial; real serial requires a configured CA.',
  })
  serial: string | null;
  @ApiProperty({ type: String, nullable: true }) issuerReference: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Always null for synthetic demo certificates.',
  })
  publicCertificate: string | null;
  @ApiProperty({
    enum: ['valid', 'expired', 'revoked', 'missing', 'rotation_pending'],
  })
  status: string;
  @ApiProperty({ nullable: true, type: String }) fingerprint: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) issuedAt:
    string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  expiresAt: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  revokedAt: string | null;
  @ApiProperty({
    description: 'Synthetic certificate. Not trusted by any device.',
  })
  demo: boolean;
}
export class OnboardingDto {
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  verifiedAt: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  certificateIssuedAt: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  assignedAt: string | null;
}
export class RequestDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) robotId: string;
  @ApiProperty() robotName: string;
  @ApiProperty() displayId: string;
  @ApiProperty({ enum: ['pending', 'approved', 'rejected'] }) status: string;
  @ApiProperty() requestedBy: string;
  @ApiProperty({ format: 'date-time' }) requestedAt: string;
  @ApiProperty({ nullable: true, type: String }) reason: string | null;
  @ApiProperty({ nullable: true, type: String }) decidedBy: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  decidedAt: string | null;
  @ApiProperty() version: number;
}
export class RobotDto extends CatalogDto {
  @ApiProperty({ type: RequestDto, nullable: true })
  registrationRequest: RequestDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  verifiedAt: string | null;
  @ApiProperty({ type: String, nullable: true }) verifiedBy: string | null;
  @ApiProperty({ example: 'R-001' }) displayId: string;
  @ApiProperty() serial: string;
  @ApiProperty() type: string;
  @ApiProperty({ type: ModelDto }) model: ModelDto;
  @ApiProperty({ type: CatalogDto }) owner: CatalogDto;
  @ApiProperty({ type: SiteDto, nullable: true }) site: SiteDto | null;
  @ApiProperty({ enum: lifecycles }) lifecycle: Lifecycle;
  @ApiProperty({ enum: ['online', 'offline', 'unknown'] }) connectivity: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  lastSeenAt: string | null;
  @ApiProperty({ type: [CapabilityDto] }) capabilities: CapabilityDto[];
  @ApiProperty({ type: [String] }) tags: string[];
  @ApiProperty({ type: [CatalogDto] }) groups: CatalogDto[];
  @ApiProperty({ nullable: true, type: String }) imageUrl: string | null;
  @ApiProperty({ type: CertificateDto }) certificate: CertificateDto;
  @ApiProperty({ type: OnboardingDto }) onboarding: OnboardingDto;
  @ApiProperty() version: number;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiProperty({ format: 'date-time' }) asOf: string;
  @ApiProperty() demo: boolean;
}
export class SummaryDto {
  @ApiProperty() total: number;
  @ApiProperty() active: number;
  @ApiProperty() pending: number;
  @ApiProperty() retired: number;
  @ApiProperty() groupCount: number;
  @ApiProperty() pendingRequestCount: number;
  @ApiProperty({ format: 'date-time' }) asOf: string;
  @ApiProperty() demo: boolean;
}
export class MembershipDto {
  @ApiProperty({ format: 'uuid' }) orgId: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['viewer', 'operator', 'administrator'] }) role: string;
  @ApiProperty() demo: boolean;
}
export class MeDto {
  @ApiProperty({type: [String], description: 'Device permissions: read, export, create, edit, assign, manageServices, retire.'}) devicePermissions: string[];
  @ApiProperty({ type: [MembershipDto] }) orgs: MembershipDto[];
  @ApiProperty({ type: MembershipDto }) activeMembership: MembershipDto;
  @ApiProperty({
    type: [String],
    description:
      'Allowed actions: read, export, register, edit, import, manageGroups, reviewRequests, verifyIdentity, manageCertificates, archive.',
  })
  permissions: string[];
  @ApiProperty({ example: 'user_demo', description: 'Database user ID; legacy string IDs are preserved.' })
  userId: string;
  @ApiProperty({ format: 'uuid' }) orgId: string;
  @ApiProperty({ enum: ['viewer', 'operator', 'administrator'] }) role: string;
  @ApiProperty() email: string;
  @ApiProperty() name: string;
  @ApiProperty() demo: boolean;
}
export class AuditDto {
  @ApiProperty() resourceType: string;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) resourceId:
    string | null;
  @ApiProperty({ format: 'uuid' }) requestId: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  safeChanges: Record<string, string>;
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ nullable: true, type: String }) robotId: string | null;
  @ApiProperty() actorId: string;
  @ApiProperty() action: string;
  @ApiProperty() message: string;
  @ApiProperty({ format: 'date-time' }) occurredAt: string;
  @ApiProperty() demo: boolean;
}
export class NotificationDto extends OmitType(AuditDto, [
  'actorId',
  'action',
  'occurredAt',
  'resourceType',
  'resourceId',
  'requestId',
  'safeChanges',
] as const) {
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) readAt:
    string | null;
}
export class OperationDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) robotId: string;
  @ApiProperty({ enum: ['issue', 'rotate'] }) kind: string;
  @ApiProperty({ enum: ['queued', 'processing', 'succeeded', 'failed'] })
  status: string;
  @ApiProperty({ nullable: true, type: String }) errorCode: string | null;
  @ApiProperty() demo: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}
export class PreviewErrorDto {
  @ApiProperty() row: number;
  @ApiPropertyOptional() column?: string;
  @ApiProperty() message: string;
}
export class PreviewDto {
  @ApiProperty({ format: 'uuid' }) batchId: string;
  @ApiProperty() rowCount: number;
  @ApiProperty({ type: [RegisterRobotDto] }) rows: RegisterRobotDto[];
  @ApiProperty({ type: [PreviewErrorDto] }) errors: PreviewErrorDto[];
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
}
export class ImportResultDto {
  @ApiProperty({ type: [String] }) ids: string[];
  @ApiProperty() count: number;
}
export class SearchResultDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['robot', 'site', 'group'] }) kind: string;
  @ApiProperty() label: string;
}
export class ErrorDto {
  @ApiProperty({ example: 409 }) statusCode: number;
  @ApiProperty({ example: 'CONFLICT' }) code: string;
  @ApiProperty({ example: 'Serial already registered.' }) message: string;
  @ApiProperty() requestId: string;
}
export class PageDto {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
