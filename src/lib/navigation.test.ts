import { describe, expect, it } from 'vitest';
import { ROLE_CONFIG, type ActorRole } from '@/types/roles';
import { getAccessibleTabs } from './roleAccess';
import { getReceptionPermissions } from './receptionWorkflow';
import { getNavigation } from './navigation';

const ALL_ROLES = Object.keys(ROLE_CONFIG) as ActorRole[];

// Parity: removing the sidebar must not remove a single destination any role could reach.
describe('navigation parity', () => {
  it.each(ALL_ROLES)('%s can reach every tab it may open', (role) => {
    const tabs = getAccessibleTabs([role]);
    const nav = getNavigation(tabs, getReceptionPermissions([role]).canRunQc);
    const reachable = new Set(nav.flatMap((hub) => hub.destinations.map((dest) => dest.tab)));
    expect(tabs.filter((tab) => !reachable.has(tab))).toEqual([]);
  });

  it.each(ALL_ROLES)('%s is offered nothing the server refuses', (role) => {
    const tabs = getAccessibleTabs([role]);
    const nav = getNavigation(tabs, getReceptionPermissions([role]).canRunQc);
    for (const dest of nav.flatMap((hub) => hub.destinations)) {
      expect(dest.tab === 'home' || tabs.includes(dest.tab)).toBe(true);
    }
  });

  it('gives inspectors a direct quality-control destination', () => {
    const nav = getNavigation(getAccessibleTabs(['inspecteur_qualite']), true);
    expect(nav.flatMap((hub) => hub.destinations).some((dest) => dest.key === 'qc')).toBe(true);
  });
});
