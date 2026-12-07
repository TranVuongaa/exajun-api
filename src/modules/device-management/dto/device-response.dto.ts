import { ApiProperty } from '@nestjs/swagger';
import {
  SpecificationDto,
  deviceTypes,
  healthValues,
  interfaces,
  serviceKinds,
} from './device.dto.js';
export class AssignmentResponseDto {
  @ApiProperty({ format: 'uuid' }) robotId: string;
  @ApiProperty({ example: 'R-001' }) robotDisplayId: string;
  @ApiProperty() slotKey: string;
  @ApiProperty() slotLabel: string;
  @ApiProperty({ format: 'date-time' }) assignedAt: string;
}
export class DeviceResponseDto {
  @ApiProperty({
    format: 'uuid',
    example: '60000000-0000-4000-8000-000000000043',
  })
  id: string;
  @ApiProperty({ example: 'DEV-043' }) displayId: string;
  @ApiProperty({ example: 'Force torque sensor' }) name: string;
  @ApiProperty({ example: 'SN-FT-0008' }) serial: string;
  @ApiProperty({ enum: deviceTypes }) type: string;
  @ApiProperty({ enum: interfaces }) interface: string;
  @ApiProperty({ type: [String] }) capabilities: string[];
  @ApiProperty({ type: [SpecificationDto] }) specs: SpecificationDto[];
  @ApiProperty({ type: String, nullable: true }) firmware: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uri' }) imageUrl:
    string | null;
  @ApiProperty({ enum: ['active', 'retired'] }) lifecycle: string;
  @ApiProperty({
    enum: healthValues,
    description: 'Unknown when missing or stale; independent of lifecycle.',
  })
  health: string;
  @ApiProperty({ enum: healthValues }) observedHealth: string;
  @ApiProperty({ enum: ['connected', 'disconnected', 'unknown'] })
  connectivity: string;
  @ApiProperty() stale: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  lastSeenAt: string | null;
  @ApiProperty({ type: AssignmentResponseDto, nullable: true })
  assignment: AssignmentResponseDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  calibrationDue: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Signed UTC calendar days until next open calibration.',
  })
  daysUntilDue: number | null;
  @ApiProperty({ type: Number, nullable: true, minimum: 0 }) overdueDays:
    number | null;
  @ApiProperty({ minimum: 1 }) version: number;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiProperty({ format: 'date-time' }) asOf: string;
  @ApiProperty() demo: boolean;
}
export class DeviceSummaryDto {
  @ApiProperty() total: number;
  @ApiProperty() assigned: number;
  @ApiProperty() spare: number;
  @ApiProperty() retired: number;
  @ApiProperty({
    description:
      'Distinct active devices with scheduled service due today or earlier; overlaps assignment counts.',
  })
  serviceDue: number;
  @ApiProperty({ format: 'date-time' }) asOf: string;
  @ApiProperty() demo: boolean;
}
export class DeviceServiceDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) deviceId: string;
  @ApiProperty() deviceDisplayId: string;
  @ApiProperty() deviceName: string;
  @ApiProperty({ enum: serviceKinds }) kind: string;
  @ApiProperty({ format: 'date' }) dueDate: string;
  @ApiProperty({ enum: ['scheduled', 'completed', 'cancelled'] })
  status: string;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['upcoming', 'due_today', 'overdue', null],
  })
  dueState: string | null;
  @ApiProperty({ type: Number, nullable: true }) daysUntilDue: number | null;
  @ApiProperty({ type: Number, nullable: true }) overdueDays: number | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  performedAt: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  completedAt: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  cancelledAt: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
  @ApiProperty({ type: String, nullable: true }) reason: string | null;
  @ApiProperty() actorId: string;
  @ApiProperty() version: number;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
  @ApiProperty({ format: 'date-time' }) asOf: string;
  @ApiProperty() demo: boolean;
}
export class DeviceDocumentDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() kind: string;
  @ApiProperty() title: string;
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uri',
    description:
      'Approved HTTPS link; null for synthetic or unavailable documents.',
  })
  url: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' }) issuedOn:
    string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' }) expiresOn:
    string | null;
  @ApiProperty() demo: boolean;
}
export class TopologyNodeDto {
  @ApiProperty() slotKey: string;
  @ApiProperty() label: string;
  @ApiProperty({ type: String, nullable: true }) parentSlotKey: string | null;
  @ApiProperty({ type: DeviceResponseDto, nullable: true })
  device: DeviceResponseDto | null;
}
export class CompatibilityDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null if the robot model has no configured slots.',
  })
  slotKey: string | null;
  @ApiProperty({ enum: ['compatible', 'incompatible', 'unknown'] })
  status: string;
  @ApiProperty({ type: [String], example: ['TYPE_MISMATCH'] })
  reasons: string[];
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  occupiedByDeviceId: string | null;
}
export class DeviceHistoryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() resourceType: string;
  @ApiProperty({ format: 'uuid' }) resourceId: string;
  @ApiProperty() actorId: string;
  @ApiProperty() action: string;
  @ApiProperty() message: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  safeChanges: Record<string, string>;
  @ApiProperty({ format: 'uuid' }) requestId: string;
  @ApiProperty({ format: 'date-time' }) occurredAt: string;
  @ApiProperty() demo: boolean;
}
export class DeviceCatalogDto {
  @ApiProperty({ type: [String] }) types: string[];
  @ApiProperty({ type: [String] }) interfaces: string[];
  @ApiProperty({ type: [String] }) health: string[];
  @ApiProperty({ type: [String] }) lifecycle: string[];
  @ApiProperty({ type: [String] }) serviceKinds: string[];
  @ApiProperty({ type: [String] }) capabilityCodes: string[];
  @ApiProperty({ type: [SpecificationDto] })
  specificationExamples: SpecificationDto[];
}
export interface DevicePage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
