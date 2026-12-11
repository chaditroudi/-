import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ROLE_CONFIG, type ActorRole } from '@/types/roles';
import { getAccessibleTabs } from '@/lib/roleAccess';
import { RoleLanding } from './RoleLanding';
import { getDailyAction, getFloorLandingTarget } from '@/lib/roleLanding';

describe('daily role actions', () => {
  it.each(Object.keys(ROLE_CONFIG) as ActorRole[])('keeps the primary action inside %s’s authorized workspace', role => {
    const tabs = getAccessibleTabs([role]);
    const action = getDailyAction([role], tabs);
    if (action) expect(tabs).toContain(action.tab);
  });
  it('takes an inspector directly to the existing QC queue', () => {
    const navigate = vi.fn();
    render(<RoleLanding roles={['inspecteur_qualite']} tabs={getAccessibleTabs(['inspecteur_qualite'])} onNavigate={navigate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Contrôler un lot' }));
    expect(navigate).toHaveBeenCalledWith('receptions', { view: 'qc' });
  });
  it('opens the real reception intake and never offers it to an inspector', () => {
    expect(getDailyAction(['operateur_reception'], getAccessibleTabs(['operateur_reception']))).toMatchObject({ label: 'Nouvelle réception', options: { view: 'new' } });
    expect(getDailyAction(['inspecteur_qualite'], getAccessibleTabs(['inspecteur_qualite']))?.label).not.toBe('Nouvelle réception');
  });
  it('never offers restricted stock to the production manager', () => {
    expect(getDailyAction(['responsable_production'], getAccessibleTabs(['responsable_production']))?.tab).toBe('production');
  });
  it.each([
    ['responsable_maintenance', 'maintenance'], ['technicien_maintenance', 'maintenance'],
    ['responsable_logistique', 'logistics'], ['technico_commercial', 'export'],
  ] as const)('prioritizes %s’s daily work over secondary modules', (role, tab) => {
    expect(getDailyAction([role], getAccessibleTabs([role]))?.tab).toBe(tab);
  });
});

describe('role-based direct landing targets', () => {
  it.each([
    ['inspecteur_qualite', { tab: 'receptions', view: 'qc' }],
    ['operateur_reception', { tab: 'receptions', view: 'today' }],
    ['operateur_nettoyage', { tab: 'production', view: 'nettoyage' }],
    ['operateur_fumigation', { tab: 'production', view: 'fumigation' }],
    ['operateur_triage_ia', { tab: 'production', view: 'triage' }],
    ['operateur_conditionnement', { tab: 'packaging' }],
    ['operateur_emballage', { tab: 'packaging' }],
    ['magasinier_wms', { tab: 'storage' }],
    ['technicien_maintenance', { tab: 'maintenance' }],
  ] as const)('lands %s directly on %o', (role, expected) => {
    const tabs = getAccessibleTabs([role]);
    expect(getFloorLandingTarget([role], tabs)).toEqual(expected);
  });

  it('falls back to production today view when stage tabs are hidden by permissions', () => {
    expect(
      getFloorLandingTarget(['operateur_nettoyage'], getAccessibleTabs(['operateur_nettoyage']), { stagesReadable: false }),
    ).toEqual({ tab: 'production', view: 'today' });
  });

  it('returns null when the operational workspace tab is unavailable', () => {
    const withoutPackaging = getAccessibleTabs(['operateur_conditionnement']).filter((tab) => tab !== 'packaging');
    expect(getFloorLandingTarget(['operateur_conditionnement'], withoutPackaging)).toBeNull();
  });

  it('lands combined packaging operator roles on packaging', () => {
    const roles: ActorRole[] = ['operateur_conditionnement', 'operateur_emballage'];
    expect(getFloorLandingTarget(roles, getAccessibleTabs(roles))).toEqual({ tab: 'packaging' });
  });

  it('returns null for multi-station floor users so they stay on Home overview', () => {
    const roles: ActorRole[] = ['operateur_nettoyage', 'operateur_conditionnement'];
    expect(getFloorLandingTarget(roles, getAccessibleTabs(roles))).toBeNull();
  });

  const nonFloorRoles: ActorRole[] = [
    'directeur_general',
    'directeur_usine',
    'administrateur_systeme',
    'responsable_qualite',
    'chef_reception',
    'responsable_production',
    'auditeur_externe',
    'fournisseur_externe',
  ];

  it.each(nonFloorRoles)('preserves normal Home landing (null direct floor target) for %s', (role) => {
    expect(getFloorLandingTarget([role], getAccessibleTabs([role]))).toBeNull();
  });
});
