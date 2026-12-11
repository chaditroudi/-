import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorRole } from '@/types/roles';

const auth = vi.hoisted(() => ({ roles: [] as ActorRole[] }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({ roles: auth.roles, profile: { full_name: 'Packaging Op' }, user: { id: 'u-pack' } }),
}));
vi.mock('@/hooks/usePackaging', () => ({
  usePackagingKpis: () => ({ data: { orders_in_progress: 2, units_today: 500, total_boxes_produced: 20, palettes_sealed: 1, blocked_orders: 0 }, isLoading: false }),
  usePackagingOrders: () => ({ data: [{ id: 'po-1', status: 'EN_COURS' }], isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/useBranding', () => ({
  useBranding: () => ({ gs1_prefix: '', brandName: 'Test Brand' }),
}));
vi.mock('@/hooks/useSettings', () => ({
  useSiteSettings: () => ({ data: {} }),
}));

vi.mock('./orders/PackagingOrderPanel', () => ({
  PackagingOrderPanel: ({ floorMode }: { floorMode?: boolean }) => (
    <div data-testid="orders-panel" data-floor={String(Boolean(floorMode))} />
  ),
}));
vi.mock('./palettes/PalettePanel', () => ({
  PalettePanel: ({ floorMode }: { floorMode?: boolean }) => (
    <div data-testid="palettes-panel" data-floor={String(Boolean(floorMode))} />
  ),
}));
vi.mock('./bom/BOMPanel', () => ({ BOMPanel: () => <div data-testid="bom-panel" /> }));
vi.mock('./labels/LabelTemplatePanel', () => ({ LabelTemplatePanel: () => <div data-testid="labels-panel" /> }));

const { PackagingDashboard } = await import('./PackagingDashboard');

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(cleanup);

describe('PackagingDashboard floor mode vs supervisor mode', () => {
  it('shows only OF à produire and Mes palettes in floor mode and hides BOM, Labels, reports, and GS1 banner', () => {
    auth.roles = ['operateur_conditionnement'];
    render(<PackagingDashboard />);

    expect(screen.getByRole('tab', { name: /of à produire/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /mes palettes/i })).toBeInTheDocument();
    expect(screen.getByTestId('orders-panel')).toHaveAttribute('data-floor', 'true');

    expect(screen.queryByRole('tab', { name: /nomenclatures/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /étiquettes/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /rapport journalier/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /étiquette pf rapide/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/aucun préfixe gs1/i)).not.toBeInTheDocument();
  });

  it('preserves full management tabs, GS1 warning, and daily reports for responsable_production', () => {
    auth.roles = ['responsable_production'];
    render(<PackagingDashboard />);

    expect(screen.getByRole('tab', { name: /of conditionnement/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /nomenclatures/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /étiquettes/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /palettes/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /rapport journalier/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /étiquette pf rapide/i })).toBeInTheDocument();
    expect(screen.getByTestId('orders-panel')).toHaveAttribute('data-floor', 'false');
  });
});
