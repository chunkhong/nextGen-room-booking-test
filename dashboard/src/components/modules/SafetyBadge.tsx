import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { ModuleSafety } from '@/types';

const META: Record<ModuleSafety['level'], { label: string; title: string; variant: 'success' | 'danger' | 'warning'; icon: typeof ShieldCheck }> = {
  'read-only': {
    label: 'Read-only',
    title: 'The test code states it is read-only or blocks write requests. Still requires a safety review.',
    variant: 'success',
    icon: ShieldCheck,
  },
  'writes-data': {
    label: 'Writes data',
    title: 'Creates, changes or deletes data, or makes bookings / payments. Real execution is blocked.',
    variant: 'danger',
    icon: ShieldAlert,
  },
  unknown: {
    label: 'Unverified',
    title: 'The code does not state whether it is read-only. Manual review required.',
    variant: 'warning',
    icon: ShieldQuestion,
  },
};

export function SafetyBadge({ level }: { level: ModuleSafety['level'] }) {
  const m = META[level];
  const Icon = m.icon;
  return (
    <Badge variant={m.variant} title={m.title}>
      <Icon className="h-3 w-3" />
      {m.label}
    </Badge>
  );
}
