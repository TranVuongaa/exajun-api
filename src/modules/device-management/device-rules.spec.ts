import { checkCompatibility, csvCell, dueFields } from './device-rules.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateDeviceDto,
  CreateServiceDto,
  EditDeviceDto,
} from './dto/device.dto.js';
const device = {
  id: 'd',
  type: 'force_torque_sensor',
  interface: 'Ethernet',
  capabilities: ['force_torque'],
  lifecycle: 'active',
};
const robot = { lifecycle: 'active' };
const slot = {
  slotKey: 'tool',
  label: 'Tool',
  parentSlotKey: null,
  allowedTypes: ['force_torque_sensor'],
  allowedInterfaces: ['Ethernet'],
  requiredCapabilities: ['force_torque'],
  occupiedByDeviceId: null,
};
describe('Device domain rules', () => {
  it('never claims compatibility with absent rules', () => {
    expect(checkCompatibility(device, robot, null).status).toBe('unknown');
    expect(
      checkCompatibility(device, robot, { ...slot, allowedTypes: [] }).status,
    ).toBe('unknown');
  });
  it('checks type, interface, capabilities, lifecycle and occupancy', () => {
    expect(checkCompatibility(device, robot, slot).status).toBe('compatible');
    expect(
      checkCompatibility(
        {
          ...device,
          type: 'camera',
          interface: 'GigE',
          capabilities: [],
          lifecycle: 'retired',
        },
        { lifecycle: 'retired' },
        { ...slot, occupiedByDeviceId: 'other' },
      ).reasons,
    ).toEqual([
      'DEVICE_RETIRED',
      'ROBOT_RETIRED',
      'TYPE_MISMATCH',
      'INTERFACE_MISMATCH',
      'CAPABILITY_MISSING',
      'SLOT_OCCUPIED',
    ]);
  });
  it('treats due today as due, not overdue, across UTC midnight', () => {
    expect(
      dueFields('2026-12-07', new Date('2026-12-06T23:59:59Z')),
    ).toMatchObject({ dueState: 'upcoming', daysUntilDue: 1, overdueDays: 0 });
    expect(
      dueFields('2026-12-07', new Date('2026-12-07T00:00:00Z')),
    ).toMatchObject({ dueState: 'due_today', daysUntilDue: 0, overdueDays: 0 });
    expect(
      dueFields('2026-12-07', new Date('2026-12-08T00:00:00Z')),
    ).toMatchObject({ dueState: 'overdue', overdueDays: 1 });
    expect(dueFields('2026-12-07', new Date(), false).dueState).toBeNull();
    expect(dueFields(null, new Date()).daysUntilDue).toBeNull();
  });
  it('escapes quotes and neutralizes CSV formulas and whitespace prefixes', () => {
    for (const input of ['=SUM(1,2)', ' +cmd', '@cmd', '-cmd', '\tcmd'])
      expect(csvCell(input)).toMatch(/^"'/);
    expect(csvCell('a"b')).toBe('"a""b"');
  });
  it('rejects null required metadata, invalid specifications and unsafe image URLs', async () => {
    for (const body of [
      { version: 1, name: null },
      { version: 1, capabilities: null },
      { version: 1, specs: [null] },
      { version: 1, specs: [1] },
      { version: 1, imageUrl: 'http://example.com/x' },
      { version: 1, imageUrl: 'https://user:password@example.com/x' },
      {
        version: 1,
        specs: [{ code: 'weight', label: 'Weight', value: {}, unit: 'kg' }],
      },
    ])
      expect(
        (await validate(plainToInstance(EditDeviceDto, body))).length,
      ).toBeGreaterThan(0);
    expect(
      await validate(
        plainToInstance(EditDeviceDto, {
          version: 1,
          imageUrl: null,
          firmware: null,
        }),
      ),
    ).toHaveLength(0);
  });
  it('normalizes serial and rejects impossible calendar dates', async () => {
    const d = plainToInstance(CreateDeviceDto, {
      name: ' Sensor ',
      serial: ' abc ',
      type: 'force_torque_sensor',
      interface: 'Ethernet',
    });
    expect(await validate(d)).toHaveLength(0);
    expect(d.serial).toBe('ABC');
    expect(
      (
        await validate(
          plainToInstance(CreateServiceDto, {
            deviceId: '60000000-0000-4000-8000-000000000043',
            kind: 'calibration',
            dueDate: '2026-02-30',
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});
