import type { CompatibilityDto } from './dto/device-response.dto.js';
export interface SlotRule {
  slotKey: string;
  label: string;
  parentSlotKey: string | null;
  allowedTypes: string[];
  allowedInterfaces: string[];
  requiredCapabilities: string[];
  occupiedByDeviceId: string | null;
}
export function checkCompatibility(
  device: {
    id: string;
    type: string;
    interface: string;
    capabilities: string[];
    lifecycle: string;
  },
  robot: { lifecycle: string },
  slot: SlotRule | null,
): CompatibilityDto {
  const reasons: string[] = [];
  if (!slot || !slot.allowedTypes.length || !slot.allowedInterfaces.length)
    return {
      slotKey: slot?.slotKey ?? null,
      status: 'unknown',
      reasons: ['RULES_MISSING'],
      occupiedByDeviceId: slot?.occupiedByDeviceId ?? null,
    };
  if (device.lifecycle === 'retired') reasons.push('DEVICE_RETIRED');
  if (robot.lifecycle === 'retired') reasons.push('ROBOT_RETIRED');
  if (!slot.allowedTypes.includes(device.type)) reasons.push('TYPE_MISMATCH');
  if (!slot.allowedInterfaces.includes(device.interface))
    reasons.push('INTERFACE_MISMATCH');
  if (!slot.requiredCapabilities.every((c) => device.capabilities.includes(c)))
    reasons.push('CAPABILITY_MISSING');
  if (slot.occupiedByDeviceId && slot.occupiedByDeviceId !== device.id)
    reasons.push('SLOT_OCCUPIED');
  return {
    slotKey: slot.slotKey,
    status: reasons.length ? 'incompatible' : 'compatible',
    reasons,
    occupiedByDeviceId: slot.occupiedByDeviceId,
  };
}
export function dueFields(
  dueDate: string | null,
  asOf: Date,
  scheduled = true,
) {
  if (!dueDate || !scheduled)
    return { dueState: null, daysUntilDue: null, overdueDays: null };
  const today = asOf.toISOString().slice(0, 10);
  const days = Math.round(
    (Date.parse(dueDate + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) /
      86400000,
  );
  return {
    dueState: days < 0 ? 'overdue' : days === 0 ? 'due_today' : 'upcoming',
    daysUntilDue: days,
    overdueDays: Math.max(0, -days),
  };
}
export function csvCell(value: string | number | null | undefined) {
  let s = String(value ?? '');
  if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
