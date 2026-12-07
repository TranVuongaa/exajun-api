import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  registerDecorator,
} from 'class-validator';
export const deviceTypes = [
  'servo_drive',
  'encoder',
  'force_torque_sensor',
  'camera',
  'controller',
  'temperature_sensor',
];
export const interfaces = ['EtherCAT', 'BiSS-C', 'Ethernet', 'GigE', 'I2C'];
export const healthValues = ['healthy', 'warning', 'fault', 'unknown'];
export const serviceKinds = [
  'calibration',
  'preventive_check',
  'cleaning',
  'repair',
];
export const capabilityCodes = [
  'joint_drive',
  'position_feedback',
  'force_torque',
  'image_capture',
  'control',
  'temperature',
];
const optional = () => ValidateIf((_o: unknown, v: unknown) => v !== undefined);
const nullable = () =>
  ValidateIf((_o: unknown, v: unknown) => v !== undefined && v !== null);
const trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
function SpecValue() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'specValue',
      target: object.constructor,
      propertyName,
      validator: {
        validate: (v: unknown) =>
          (typeof v === 'string' && v.length <= 200 && v.trim().length > 0) ||
          (typeof v === 'number' && Number.isFinite(v)),
        defaultMessage: () =>
          'value must be a finite number or non-empty string of at most 200 characters',
      },
    });
}
function HttpsUrl() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'httpsUrl',
      target: object.constructor,
      propertyName,
      validator: {
        validate: (v: unknown) => {
          try {
            const u = new URL(String(v));
            return (
              typeof v === 'string' &&
              v.length <= 2000 &&
              u.protocol === 'https:' &&
              !u.username &&
              !u.password
            );
          } catch {
            return false;
          }
        },
        defaultMessage: () => 'URL must be HTTPS without credentials',
      },
    });
}
export class DevicePageQuery {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 1000000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000000)
  page = 1;
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}
export class DeviceQuery extends DevicePageQuery {
  @ApiPropertyOptional({ default: 7, minimum: 1, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  override pageSize = 7;
  @ApiPropertyOptional({ maxLength: 100 })
  @optional()
  @trim()
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @optional()
  @trim()
  @IsString()
  @MaxLength(100)
  serial?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @optional()
  @IsUUID()
  robotId?: string;
  @ApiPropertyOptional({ enum: deviceTypes })
  @optional()
  @IsIn(deviceTypes)
  type?: string;
  @ApiPropertyOptional({ enum: healthValues })
  @optional()
  @IsIn(healthValues)
  health?: string;
  @ApiPropertyOptional({ enum: ['active', 'retired'] })
  @optional()
  @IsIn(['active', 'retired'])
  lifecycle?: string;
  @ApiPropertyOptional({ enum: ['assigned', 'spare'] })
  @optional()
  @IsIn(['assigned', 'spare'])
  assignment?: string;
  @ApiPropertyOptional({
    enum: [
      'displayId:asc',
      'displayId:desc',
      'calibrationDue:asc',
      'calibrationDue:desc',
    ],
    default: 'displayId:asc',
  })
  @IsIn([
    'displayId:asc',
    'displayId:desc',
    'calibrationDue:asc',
    'calibrationDue:desc',
  ])
  sort = 'displayId:asc';
}
export class DeviceExportQuery extends DeviceQuery {
  @ApiPropertyOptional({
    description: 'Comma-separated UUIDs; at most 1000. Intersects filters.',
    maxLength: 37000,
  })
  @optional()
  @IsString()
  @MaxLength(37000)
  ids?: string;
}
export class SpecificationDto {
  @ApiProperty({ example: 'weight' })
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,59}$/)
  code: string;
  @ApiProperty({ example: 'Weight' })
  @trim()
  @IsString()
  @Length(1, 100)
  label: string;
  @ApiProperty({
    oneOf: [{ type: 'number' }, { type: 'string' }],
    example: 0.82,
  })
  @SpecValue()
  value: number | string;
  @ApiProperty({ example: 'kg', maxLength: 40 })
  @IsString()
  @MaxLength(40)
  unit: string;
}
export class CreateDeviceDto {
  @ApiProperty({ example: 'Force torque sensor', maxLength: 120 })
  @trim()
  @IsString()
  @Length(1, 120)
  name: string;
  @ApiProperty({ example: 'SN-FT-0008', maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(1, 100)
  serial: string;
  @ApiProperty({ enum: deviceTypes }) @IsIn(deviceTypes) type: string;
  @ApiProperty({ enum: interfaces }) @IsIn(interfaces) interface: string;
  @ApiPropertyOptional({
    type: [String],
    enum: capabilityCodes,
    default: [],
    maxItems: 30,
  })
  @optional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsIn(capabilityCodes, { each: true })
  capabilities?: string[];
  @ApiPropertyOptional({ type: [SpecificationDto], default: [], maxItems: 30 })
  @optional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique((s: unknown) =>
    s && typeof s === 'object' && 'code' in s ? s.code : s,
  )
  @ValidateNested({ each: true })
  @Type(() => SpecificationDto)
  specs?: SpecificationDto[];
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @nullable()
  @trim()
  @IsString()
  @Length(1, 100)
  firmware?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'uri',
    description: 'HTTPS image URL without credentials; never fetched by API.',
  })
  @nullable()
  @HttpsUrl()
  imageUrl?: string | null;
}
export class EditDeviceDto extends PartialType(CreateDeviceDto, {
  skipNullProperties: false,
}) {
  @ApiProperty({ minimum: 1, example: 1 }) @IsInt() @Min(1) version: number;
}
export class DeviceVersionDto {
  @ApiProperty({ minimum: 1, example: 1 }) @IsInt() @Min(1) version: number;
}
export class DeviceReasonDto extends DeviceVersionDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 500,
    example: 'Development example: inventory update',
  })
  @trim()
  @IsString()
  @Length(1, 500)
  reason: string;
}
export class AssignmentDto extends DeviceReasonDto {
  @ApiProperty({
    format: 'uuid',
    example: '10000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  robotId: string;
  @ApiProperty({ example: 'tool_flange', maxLength: 80 })
  @Matches(/^[a-zA-Z0-9_-]{1,80}$/)
  slotKey: string;
}
export class CompatibilityQuery extends DevicePageQuery {
  @ApiProperty({
    format: 'uuid',
    example: '10000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  robotId: string;
  @ApiPropertyOptional({ maxLength: 80 })
  @optional()
  @Matches(/^[a-zA-Z0-9_-]{1,80}$/)
  slotKey?: string;
}
export class ServiceQuery extends DevicePageQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @optional()
  @IsUUID()
  robotId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @optional()
  @IsUUID()
  deviceId?: string;
  @ApiPropertyOptional({ enum: serviceKinds })
  @optional()
  @IsIn(serviceKinds)
  kind?: string;
  @ApiPropertyOptional({ enum: ['scheduled', 'completed', 'cancelled'] })
  @optional()
  @IsIn(['scheduled', 'completed', 'cancelled'])
  status?: string;
  @ApiPropertyOptional({ format: 'date' })
  @optional()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dueFrom?: string;
  @ApiPropertyOptional({ format: 'date' })
  @optional()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dueTo?: string;
}
export class CreateServiceDto {
  @ApiProperty({
    format: 'uuid',
    example: '60000000-0000-4000-8000-000000000043',
  })
  @IsUUID()
  deviceId: string;
  @ApiProperty({ enum: serviceKinds }) @IsIn(serviceKinds) kind: string;
  @ApiProperty({
    format: 'date',
    example: '2026-12-20',
    description: 'UTC calendar date',
  })
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dueDate: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @optional()
  @trim()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
export class EditServiceDto extends DeviceVersionDto {
  @ApiPropertyOptional({ format: 'date' })
  @optional()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dueDate?: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @optional()
  @trim()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
export class CompleteServiceDto extends DeviceVersionDto {
  @ApiProperty({
    format: 'date-time',
    example: '2026-12-07T09:00:00.000Z',
    description: 'Human-recorded performance time, UTC, not in the future.',
  })
  @Matches(/T.*Z$/)
  @IsDateString({ strict: true })
  performedAt: string;
  @ApiProperty({
    minLength: 1,
    maxLength: 1000,
    example: 'Development example: inspection completed by technician.',
  })
  @trim()
  @IsString()
  @Length(1, 1000)
  notes: string;
  @ApiPropertyOptional({
    format: 'date',
    description: 'Calibration only; later than performedAt UTC date.',
  })
  @optional()
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  nextDueDate?: string;
}
