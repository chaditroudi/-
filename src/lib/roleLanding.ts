import type { ActorRole } from '@/types/roles';
import { getRoleWorkspaceProfile, getShellDensity, type AppTab } from './roleAccess';
import type { AppNavigateOptions } from './appNavigate';
import { canWrite } from './apiAccess';

export interface FloorLandingTarget {
  tab: AppTab;
  view?: string;
}

const FLOOR_ROLE_TARGETS: Partial<Record<ActorRole, (stagesReadable: boolean) => FloorLandingTarget>> = {
  inspecteur_qualite: () => ({ tab: 'receptions', view: 'qc' }),
  operateur_reception: () => ({ tab: 'receptions', view: 'today' }),
  operateur_nettoyage: (stages) => ({ tab: 'production', view: stages ? 'nettoyage' : 'today' }),
  operateur_fumigation: (stages) => ({ tab: 'production', view: stages ? 'fumigation' : 'today' }),
  operateur_triage_ia: (stages) => ({ tab: 'production', view: stages ? 'triage' : 'today' }),
  operateur_conditionnement: () => ({ tab: 'packaging' }),
  operateur_emballage: () => ({ tab: 'packaging' }),
  magasinier_wms: () => ({ tab: 'storage' }),
  technicien_maintenance: () => ({ tab: 'maintenance' }),
};

/**
 * Direct operational landing for dedicated floor-worker roles.
 * Supervisors, direction, admins, auditors, multi-station floor users, and disabled features
 * fall back to `null` so Home remains their entry screen.
 */
export const getFloorLandingTarget = (
  roles: ActorRole[],
  accessibleTabs: AppTab[],
  options: { stagesReadable?: boolean } = {},
): FloorLandingTarget | null => {
  if (roles.length === 0 || getShellDensity(roles) !== 'floor') return null;

  const stagesReadable = options.stagesReadable ?? true;
  const targets = roles
    .map((role) => FLOOR_ROLE_TARGETS[role]?.(stagesReadable))
    .filter((entry): entry is FloorLandingTarget => Boolean(entry));

  if (targets.length === 0) return null;

  const distinct = new Map<string, FloorLandingTarget>();
  for (const target of targets) {
    distinct.set(`${target.tab}:${target.view ?? ''}`, target);
  }
  if (distinct.size !== 1) return null;

  const [target] = Array.from(distinct.values());
  return accessibleTabs.includes(target.tab) ? target : null;
};

export const getDailyAction = (roles: ActorRole[], tabs: AppTab[]): { label: string; tab: AppTab; options?: AppNavigateOptions } | null => {
  if (roles.includes('administrateur_systeme') && tabs.includes('settings')) return { label: 'Gérer les utilisateurs', tab: 'settings', options: { view: 'users' } };
  if (roles.some(role => role === 'directeur_general' || role === 'directeur_usine') && tabs.includes('live')) return { label: 'Voir l’activité de l’usine', tab: 'live' };
  if (canWrite(roles, 'receptionQc') && tabs.includes('receptions')) return { label: 'Contrôler un lot', tab: 'receptions', options: { view: 'qc' } };
  if (canWrite(roles, 'receptionCreate') && tabs.includes('receptions')) return { label: 'Nouvelle réception', tab: 'receptions', options: { view: 'new' } };
  const tasks: Array<[AppTab, string]> = [
    ['storage', 'Ouvrir le stock et les mouvements'],
    ['production', 'Ouvrir le travail en cours'], ['packaging', 'Ouvrir le conditionnement'],
    ['quality', 'Consulter les dossiers qualité'], ['purchasing', 'Ouvrir les demandes d’achat'],
    ['maintenance', 'Voir les interventions'], ['logistics', 'Voir les expéditions'],
    ['export', 'Ouvrir les commandes export'], ['customers', 'Consulter les clients'],
    ['suppliers', 'Consulter les fournisseurs'], ['hr', 'Ouvrir les ressources humaines'],
  ];
  const primary = getRoleWorkspaceProfile(roles).primaryTabs;
  const next = primary.filter(tab => tabs.includes(tab)).map(tab => tasks.find(([target]) => target === tab)).find(Boolean)
    ?? tasks.find(([tab]) => tabs.includes(tab));
  return next ? { tab: next[0], label: next[1] } : null;
};
