import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { ActorRole } from '@/types/roles';

const auth = vi.hoisted(() => ({ roles: [] as ActorRole[] }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({ roles: auth.roles, profile: { full_name: 'Test Inspector' }, user: { id: 'u-1' } }),
}));
vi.mock('@/hooks/useInboundNotices', () => ({
  useTodayPendingNotices: () => ({ data: [] }),
}));
vi.mock('@/hooks/useReceptionsV2', () => ({
  useReceptionAlerts: () => ({ data: [] }),
}));
vi.mock('@/hooks/useSuppliers', () => ({
  useSuppliers: () => ({ data: [] }),
}));
vi.mock('@/lib/offline/draftStore', () => ({
  listLocalDrafts: () => Promise.resolve([]),
}));
vi.mock('@/lib/offline/outbox', () => ({
  listOutbox: () => Promise.resolve([]),
  subscribeOutbox: () => () => {},
}));
vi.mock('@/store/api/receptionsApi', () => ({
  useSearchReceptionsQuery: () => ({ data: [], isLoading: false, isError: false }),
  useListReceptionDraftsQuery: () => ({ data: [] }),
  useAbandonReceptionDraftMutation: () => [vi.fn(), { isLoading: false }],
}));

const stub = (name: string) => () => <div data-testid={name} />;
vi.mock('./AlertsPanel', () => ({ AlertsPanel: stub('alerts-panel') }));
vi.mock('@/components/bon-reception-achat/BonReceptionAchatDashboard', () => ({
  BonReceptionAchatDashboard: stub('bra-dashboard'),
}));
vi.mock('./DateRangeFilter', () => ({ DateRangeFilter: stub('date-range') }));
vi.mock('./InboundNoticeDialog', () => ({ InboundNoticeDialog: stub('inbound-dialog') }));
vi.mock('./intake/ReceptionIntakeFlow', () => ({ ReceptionIntakeFlow: stub('intake-flow') }));
vi.mock('./ReceptionDetailV2', () => ({ ReceptionDetailV2: stub('detail-v2') }));
vi.mock('./ReceptionQcQueue', () => ({ ReceptionQcQueue: stub('qc-queue') }));

const { ReceptionDashboardV2 } = await import('./ReceptionDashboardV2');

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(async () => {
  sessionStorage.clear();
  await i18n.changeLanguage('fr');
});

afterEach(cleanup);

describe('ReceptionDashboardV2 atelier floor mode vs supervisor mode', () => {
  it('shows only À contrôler and Terminés tabs for floor inspecteur_qualite and hides intake/BRA chrome', () => {
    auth.roles = ['inspecteur_qualite'];
    render(<ReceptionDashboardV2 initialView="qc" />);

    expect(screen.getByRole('tab', { name: /à contrôler/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /terminés/i })).toBeInTheDocument();
    expect(screen.getByTestId('qc-queue')).toBeInTheDocument();

    expect(screen.queryByRole('tab', { name: /aujourd’hui|today/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /bra/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /attente/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pré-annonces/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /nouvelle réception/i })).not.toBeInTheDocument();
  });

  it('preserves full reception/QC/BRA/alerts tabs for responsable_qualite supervisors', () => {
    auth.roles = ['responsable_qualite'];
    render(<ReceptionDashboardV2 initialView="today" />);

    expect(screen.getByRole('tab', { name: /aujourd’hui/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /qc/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /bra/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /alertes/i })).toBeInTheDocument();
  });
});
