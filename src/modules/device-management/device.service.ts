import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import type { Actor } from '../auth/registry-auth.guard.js';
import { DeviceRepository, type DeviceStore } from './device.repository.js';
import {
  capabilityCodes,
  deviceTypes,
  healthValues,
  interfaces,
  serviceKinds,
  type AssignmentDto,
  type CompatibilityQuery,
  type CompleteServiceDto,
  type CreateDeviceDto,
  type CreateServiceDto,
  type DeviceExportQuery,
  type DevicePageQuery,
  type DeviceQuery,
  type DeviceReasonDto,
  type EditDeviceDto,
  type EditServiceDto,
  type ServiceQuery,
} from './dto/device.dto.js';
import type { DeviceCatalogDto } from './dto/device-response.dto.js';
import { checkCompatibility, csvCell } from './device-rules.js';
function paginate<T>(items: T[], q: DevicePageQuery) {
  return {
    items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
    total: items.length,
    page: q.page,
    pageSize: q.pageSize,
  };
}
@Injectable()
export class DeviceService {
  constructor(private readonly repo: DeviceRepository) {}
  private allow(a: Actor, admin = false) {
    if (a.role === 'viewer' || (admin && a.role !== 'administrator'))
      throw new ForbiddenException(
        admin
          ? 'Administrator permission required.'
          : 'Operator permission required.',
      );
  }
  private async mutate<T>(
    a: Actor,
    op: string,
    payload: unknown,
    key: string | undefined,
    work: (s: DeviceStore) => Promise<T>,
    admin = false,
  ): Promise<T> {
    this.allow(a, admin);
    if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key))
      throw new BadRequestException(
        'Idempotency-Key must contain 8–128 letters, digits, underscores or hyphens.',
      );
    const hash = createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex');
    return this.repo.transaction(a, async (s) => {
      const prior = await s.prior('devices:' + op, key);
      if (prior) {
        if (prior.payloadHash !== hash)
          throw new ConflictException(
            'Idempotency key was used with different input.',
          );
        return prior.response as T;
      }
      const result = await work(s);
      await s.saveReplay('devices:' + op, key, hash, result);
      return result;
    });
  }
  private async current(s: DeviceStore, id: string, version: number) {
    const d = await s.device(id);
    if (d.version !== version)
      throw new ConflictException(
        'Device changed. Reload and review your changes.',
      );
    if (d.lifecycle === 'retired')
      throw new ConflictException('Retired devices cannot be changed.');
    return d;
  }
  catalogs(): DeviceCatalogDto {
    return {
      types: deviceTypes,
      interfaces,
      health: healthValues,
      lifecycle: ['active', 'retired'],
      serviceKinds,
      capabilityCodes,
      specificationExamples: [
        { code: 'force_range', label: 'Force range', value: 500, unit: 'N' },
        { code: 'torque_range', label: 'Torque range', value: 50, unit: 'N·m' },
        { code: 'weight', label: 'Weight', value: 0.82, unit: 'kg' },
      ],
    };
  }
  list(a: Actor, q: DeviceQuery) {
    return this.repo.read(a).list(q);
  }
  device(a: Actor, id: string) {
    return this.repo.read(a).device(id);
  }
  summary(a: Actor) {
    return this.repo.read(a).summary();
  }
  history(a: Actor, id: string, q: DevicePageQuery) {
    return this.repo.read(a).history(id, q);
  }
  documents(a: Actor, id: string, q: DevicePageQuery) {
    return this.repo.read(a).documents(id, q);
  }
  async export(a: Actor, q: DeviceExportQuery) {
    this.allow(a);
    const ids = q.ids?.split(',');
    if (
      ids &&
      (!ids.length || ids.length > 1000 || ids.some((id) => !isUUID(id)))
    )
      throw new BadRequestException(
        'ids must contain at most 1000 comma-separated UUIDs.',
      );
    const data = await this.repo.read(a).list(q, ids, 10000);
    if (data.total > 10000)
      throw new PayloadTooLargeException(
        'Export exceeds 10000 rows; narrow filters.',
      );
    return (
      [
        [
          'Device ID',
          'Component',
          'Serial',
          'Assigned robot',
          'Slot',
          'Interface',
          'Health',
          'Lifecycle',
          'Calibration due',
        ],
        ...data.items.map((d) => [
          d.displayId,
          d.name,
          d.serial,
          d.assignment?.robotDisplayId,
          d.assignment?.slotKey,
          d.interface,
          d.health,
          d.lifecycle,
          d.calibrationDue,
        ]),
      ]
        .map((row) => row.map(csvCell).join(','))
        .join('\r\n') + '\r\n'
    );
  }
  create(a: Actor, d: CreateDeviceDto, key?: string) {
    return this.mutate(a, 'create', d, key, async (s) => {
      const id = await s.create(d);
      await s.audit(id, 'device.created', 'Device inventory record created.');
      return s.device(id);
    });
  }
  edit(a: Actor, id: string, d: EditDeviceDto, key?: string) {
    return this.mutate(a, 'edit:' + id, d, key, async (s) => {
      const current = await this.current(s, id, d.version);
      const merged = Object.assign({}, current, d);
      if (current.assignment) {
        const robot = await s.robot(current.assignment.robotId);
        const [slot] = await s.slots(
          robot.id,
          robot.modelId,
          current.assignment.slotKey,
        );
        if (
          checkCompatibility(merged, robot, slot ?? null).status !==
          'compatible'
        )
          throw new ConflictException(
            'Changes invalidate the current slot assignment. Unassign first.',
          );
      }
      await s.edit(id, merged);
      await s.bump(id);
      await s.audit(id, 'device.edited', 'Device metadata updated.');
      return s.device(id);
    });
  }
  assign(a: Actor, id: string, d: AssignmentDto, key?: string) {
    return this.mutate(a, 'assign:' + id, d, key, async (s) => {
      const device = await this.current(s, id, d.version),
        robot = await s.robot(d.robotId);
      const [slot] = await s.slots(robot.id, robot.modelId, d.slotKey);
      if (robot.lifecycle === 'retired')
        throw new ConflictException(
          'Retired robots cannot receive assignments.',
        );
      const check = checkCompatibility(device, robot, slot ?? null);
      if (check.reasons.includes('SLOT_OCCUPIED'))
        throw new ConflictException('Slot is occupied.');
      if (check.status !== 'compatible')
        throw new UnprocessableEntityException(
          'Assignment rejected: ' + check.reasons.join(', '),
        );
      await s.closeAssignment(id);
      await s.assign(id, robot.id, robot.modelId, d.slotKey, d.reason);
      await s.bump(id);
      await s.audit(id, 'device.assigned', d.reason, 'device', id, {
        robotId: robot.id,
        slotKey: d.slotKey,
        previousRobotId: device.assignment?.robotId ?? '',
        previousSlotKey: device.assignment?.slotKey ?? '',
      });
      return s.device(id);
    });
  }
  unassign(a: Actor, id: string, d: DeviceReasonDto, key?: string) {
    return this.mutate(a, 'unassign:' + id, d, key, async (s) => {
      const device = await this.current(s, id, d.version);
      if (!device.assignment)
        throw new ConflictException('Device is already unassigned.');
      await s.closeAssignment(id);
      await s.bump(id);
      await s.audit(id, 'device.unassigned', d.reason, 'device', id, {
        previousRobotId: device.assignment.robotId,
        previousSlotKey: device.assignment.slotKey,
      });
      return s.device(id);
    });
  }
  retire(a: Actor, id: string, d: DeviceReasonDto, key?: string) {
    return this.mutate(
      a,
      'retire:' + id,
      d,
      key,
      async (s) => {
        const device = await this.current(s, id, d.version);
        if (device.assignment || (await s.openServices(id)))
          throw new ConflictException(
            'Unassign device and resolve open services before retiring.',
          );
        await s.retire(id);
        await s.bump(id);
        await s.audit(id, 'device.retired', d.reason);
        return s.device(id);
      },
      true,
    );
  }
  async topology(a: Actor, id: string, q: DevicePageQuery) {
    const s = this.repo.read(a),
      robot = await s.robot(id),
      page = await s.slotPage(id, robot.modelId, q);
    return {
      ...page,
      items: await Promise.all(
        page.items.map(async (slot) => ({
          slotKey: slot.slotKey,
          label: slot.label,
          parentSlotKey: slot.parentSlotKey,
          device: slot.occupiedByDeviceId
            ? await s.device(slot.occupiedByDeviceId)
            : null,
        })),
      ),
    };
  }
  async compatibility(a: Actor, id: string, q: CompatibilityQuery) {
    const s = this.repo.read(a),
      device = await s.device(id),
      robot = await s.robot(q.robotId),
      page = await s.slotPage(robot.id, robot.modelId, q, q.slotKey);
    if (!page.total)
      return paginate([checkCompatibility(device, robot, null)], q);
    return {
      ...page,
      items: page.items.map((slot) => checkCompatibility(device, robot, slot)),
    };
  }

  services(a: Actor, q: ServiceQuery) {
    if (q.dueFrom && q.dueTo && q.dueFrom > q.dueTo)
      throw new BadRequestException('dueFrom must not be later than dueTo.');
    return this.repo.read(a).services(q);
  }
  schedule(a: Actor, d: CreateServiceDto, key?: string) {
    return this.mutate(a, 'schedule', d, key, async (s) => {
      const device = await s.device(d.deviceId);
      if (device.lifecycle === 'retired')
        throw new ConflictException(
          'Cannot schedule service for a retired device.',
        );
      const id = await s.createService(d);
      await s.bump(d.deviceId);
      await s.audit(
        id,
        'device_service.scheduled',
        'Service scheduled.',
        'device_service',
        d.deviceId,
        { kind: d.kind, dueDate: d.dueDate },
      );
      return s.service(id);
    });
  }
  private async currentService(s: DeviceStore, id: string, version: number) {
    const service = await s.service(id);
    if (service.version !== version)
      throw new ConflictException(
        'Service changed. Reload and review your changes.',
      );
    if (service.status !== 'scheduled')
      throw new ConflictException(
        'Completed and cancelled service records are immutable.',
      );
    return service;
  }
  editService(a: Actor, id: string, d: EditServiceDto, key?: string) {
    return this.mutate(a, 'edit-service:' + id, d, key, async (s) => {
      const service = await this.currentService(s, id, d.version);
      await s.editService(
        id,
        d.dueDate ?? service.dueDate,
        d.notes ?? service.notes,
      );
      await s.bump(service.deviceId);
      await s.audit(
        id,
        'device_service.edited',
        'Service schedule updated.',
        'device_service',
        service.deviceId,
        { dueDate: d.dueDate ?? service.dueDate },
      );
      return s.service(id);
    });
  }
  complete(a: Actor, id: string, d: CompleteServiceDto, key?: string) {
    return this.mutate(a, 'complete:' + id, d, key, async (s) => {
      const service = await this.currentService(s, id, d.version);
      if (Date.parse(d.performedAt) > Date.now())
        throw new BadRequestException('performedAt cannot be in the future.');
      if (
        d.nextDueDate &&
        (service.kind !== 'calibration' ||
          d.nextDueDate <= d.performedAt.slice(0, 10))
      )
        throw new BadRequestException(
          'nextDueDate requires calibration and must be later than performedAt.',
        );
      await s.finishService(id, 'completed', d.notes, d.performedAt, null);
      await s.audit(
        id,
        'device_service.completed',
        d.notes,
        'device_service',
        service.deviceId,
      );
      if (d.nextDueDate) {
        const next = await s.createService({
          deviceId: service.deviceId,
          kind: 'calibration',
          dueDate: d.nextDueDate,
          notes: 'Next calibration after recorded completion.',
        });
        await s.audit(
          next,
          'device_service.scheduled',
          'Next calibration scheduled.',
          'device_service',
          service.deviceId,
          { previousServiceId: id, dueDate: d.nextDueDate },
        );
      }
      await s.bump(service.deviceId);
      return s.service(id);
    });
  }
  cancel(a: Actor, id: string, d: DeviceReasonDto, key?: string) {
    return this.mutate(a, 'cancel:' + id, d, key, async (s) => {
      const service = await this.currentService(s, id, d.version);
      await s.finishService(id, 'cancelled', service.notes, null, d.reason);
      await s.bump(service.deviceId);
      await s.audit(
        id,
        'device_service.cancelled',
        d.reason,
        'device_service',
        service.deviceId,
      );
      return s.service(id);
    });
  }
}
