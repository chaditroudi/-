import { useEffect, useState } from 'react';

import { axiosClient } from '@/lib/axiosClient';
import { describeEnvironment, type EnvironmentHealth } from '@/lib/environmentLabel';

export const EnvironmentRibbon = () => {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    axiosClient
      .get<EnvironmentHealth>('/health')
      .then((response) => { if (active) setLabel(describeEnvironment(response.data)); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  if (!label) return null;

  return (
    <div
      role="status"
      className="pointer-events-none above-dock fixed end-3 z-[46] mb-1.5 w-max max-w-[calc(100vw-1.5rem)] truncate rounded-full border border-warning/30 bg-warning/95 px-2.5 py-0.5 text-[11px] font-medium text-warning-foreground shadow-sm"
    >
      {label}
    </div>
  );
};
