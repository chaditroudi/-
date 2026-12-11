import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { store } from '@/store';
import { StorageZonesOverview } from '@/components/batches/StorageZonesOverview';
import { ScanStation } from '@/components/scan/ScanStation';

const mocks = vi.hoisted(() => ({
  roles: ['magasinier_wms'] as string[],
  scanResolve: vi.fn(),
  getPassport: vi.fn(),
  suggestLocation: vi.fn(),
}));

const renderWithStore = (ui: React.ReactElement) =>
  render(<Provider store={store}>{ui}</Provider>);

vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({
    roles: mocks.roles,
    user: { id: 'u-1', email: 'magasinier@royalpalm.tn' },
    profile: { full_name: 'Karim Magasin' },
  }),
}));

vi.mock('@/contexts/AiGuideContext', () => ({
  useAiGuideUi: () => ({ setEntityId: vi.fn() }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey, queryFn, enabled }: { queryKey?: unknown[]; queryFn: () => Promise<unknown>; enabled?: boolean }) => {
    if (enabled === false || queryKey?.[0] !== 'lot-lookup') {
      return { data: null, isLoading: false, error: null };
    }
    return {
      data: {
        id: 'lot-scan-1',
        lot_internal: 'REC-2026-777',
        lot_supplier: 'FOUR-01',
        stock_status: 'STOCK_LIBERE',
        quantity: 620,
        unit: 'kg',
        variety: 'Deglet Nour',
        grade: 'EXTRA',
        storage_zone_code: null,
        created_at: '2026-12-01T10:00:00Z',
        reception: { reception_number: 'BR-2026-010' },
        qc_inspection: null,
        _resolveFn: queryFn,
      },
      isLoading: false,
      error: null,
    };
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/hooks/useBatches', () => ({
  useStockLots: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/hooks/useStock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useStock')>();
  const mockLots = [
    {
      id: 'rec-lot-1',
      lot_internal: 'REC-2026-100',
      lot_supplier: 'F-10',
      variety: 'Deglet Nour',
      grade: 'EXTRA',
      quantity: 450,
      unit: 'kg',
      stock_status: 'STOCK_LIBERE',
      storage_zone_code: null,
      reception_status: 'VALIDATED',
    },
  ];
  return {
    ...actual,
    useAllReceptionLots: () => ({
      data: mockLots,
      currentData: mockLots,
      isLoading: false,
      error: null,
      fulfilledTimeStamp: Date.now(),
      refetch: vi.fn(),
    }),
    useInventoryCounts: () => ({ data: [], isLoading: false }),
  };
});

vi.mock('@/hooks/useReceptionsV2', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useReceptionsV2')>();
  const mockLots = [
    {
      id: 'rec-lot-1',
      lot_internal: 'REC-2026-100',
      lot_supplier: 'F-10',
      variety: 'Deglet Nour',
      grade: 'EXTRA',
      quantity: 450,
      unit: 'kg',
      stock_status: 'STOCK_LIBERE',
      storage_zone_code: null,
      reception_status: 'VALIDATED',
    },
  ];
  return {
    ...actual,
    useAllReceptionLots: () => ({
      data: mockLots,
      currentData: mockLots,
      isLoading: false,
      error: null,
      fulfilledTimeStamp: Date.now(),
      refetch: vi.fn(),
    }),
    useRawStorageOverdueReceptions: () => ({ data: [], isLoading: false }),
    useMoveReceptionLotToStorage: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock('@/hooks/useStorageModule3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useStorageModule3')>();
  return {
    ...actual,
    useStorageZones: () => ({
      data: [{ id: 'z-1', code: 'ZF-01', name: 'Zone Froid 1', family: 'cold', is_active: true, capacity_kg: 10000, current_load_kg: 2000 }],
      isLoading: false,
    }),
    useModule3StorageZones: () => ({
      data: [{ id: 'z-1', code: 'ZF-01', name: 'Zone Froid 1', family: 'cold', is_active: true, capacity_kg: 10000, current_load_kg: 2000 }],
      isLoading: false,
    }),
    useStorageZonesMetrics: () => ({ data: [], isLoading: false }),
    useStorageLocations: () => ({ data: [], isLoading: false }),
    useStorageLocationMovements: () => ({ data: [], isLoading: false }),
    useStorageEnvironmentLogs: () => ({ data: [], isLoading: false }),
    useStorageDlcAlerts: () => ({ data: [] }),
    useCreateStorageLocation: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useUpdateStorageLocation: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCreateStorageZone: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useUpdateStorageZone: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeleteStorageZone: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useMoveStorageStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRecordStorageEnvironment: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useSeedStorageModule3: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useSuggestStorageLocation: () => ({ mutateAsync: mocks.suggestLocation, isPending: false }),
  };
});

vi.mock('@/lib/api/scan', () => ({
  scanApi: { resolve: mocks.scanResolve },
}));

vi.mock('@/lib/api/trust', () => ({
  trustApi: { getPassport: mocks.getPassport },
}));

vi.mock('@/lib/api/receptions', () => ({
  receptionsApi: { lookupLot: vi.fn() },
}));

vi.mock('@/hooks/useLotTraceability', () => ({
  useLiveLotTraceability: () => ({ data: null, isLoading: false, isError: false, refetch: vi.fn(), recentChanges: [], lastLiveUpdateAt: null }),
  useLotGenealogy: () => ({ data: null, isLoading: false }),
}));

beforeAll(async () => {
  await i18n.changeLanguage('fr');
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('Sprint 2 — Warehouse Floor Mode & Scan-to-Action', () => {
  it('defaults magasinier_wms to Lots tab and hides admin Zone CRUD tab', () => {
    mocks.roles = ['magasinier_wms'];
    renderWithStore(<StorageZonesOverview />);

    expect(screen.getByRole('tab', { name: /Lots à ranger/i })).toHaveAttribute('data-state', 'active');
    expect(screen.getByRole('tab', { name: /Mouvements/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Zones/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Gestion/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Vue d'ensemble/i })).not.toBeInTheDocument();
  });

  it('exposes full overview and Gestion tabs to responsable_stock', () => {
    mocks.roles = ['responsable_stock'];
    renderWithStore(<StorageZonesOverview />);

    expect(screen.getByRole('tab', { name: /Vue d'ensemble/i })).toHaveAttribute('data-state', 'active');
    expect(screen.getByRole('tab', { name: /Gestion/i })).toBeInTheDocument();
  });

  it('guides non-reception floor roles on ScanStation and triggers onNavigate from lot passport quick CTAs', async () => {
    mocks.roles = ['operateur_conditionnement'];
    const onNavigate = vi.fn();
    renderWithStore(<ScanStation onNavigate={onNavigate} />);

    expect(screen.getByText(/Scannez un code QR ou saisissez un numéro de lot/i)).toBeInTheDocument();

    const codeInput = screen.getByPlaceholderText(/Code lot/i);
    fireEvent.change(codeInput, { target: { value: 'REC-2026-777' } });
    fireEvent.click(screen.getByRole('button', { name: /Rechercher ce lot/i }));

    await waitFor(() => {
      expect(screen.getAllByText('REC-2026-777').length).toBeGreaterThan(0);
    });

    const quickActionBtn = screen.getByRole('button', { name: /Ouvrir Conditionnement/i });
    fireEvent.click(quickActionBtn);
    expect(onNavigate).toHaveBeenCalledWith('packaging');
  });
});
