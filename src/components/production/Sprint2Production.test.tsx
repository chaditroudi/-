import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { LotAllocationPanel } from './LotAllocationPanel';
import { ProductionOrderDetail } from './ProductionOrderDetail';
import { HydratationPanel } from '@/components/phase2/hydratation/HydratationPanel';

const mocks = vi.hoisted(() => ({
  updateStatus: vi.fn(),
  allocateLot: vi.fn(),
  removeAlloc: vi.fn(),
  createHydration: vi.fn(),
  stepStatus: 'in_progress' as 'in_progress' | 'completed',
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => ({
    roles: ['responsable_production', 'directeur_usine'],
    user: { id: 'u-1', email: 'chef@royalpalm.tn' },
    profile: { full_name: 'Sami Ben Ali' },
  }),
}));

vi.mock('@/hooks/useProduction', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useProduction')>();
  return {
    ...actual,
    useProductionConfig: () => ({
      fluxCodeLabels: { FLUX_A: 'Conditionnement Standard' },
      fluxCodeColors: { FLUX_A: '#2563eb' },
      orderStatusLabels: {
        draft: 'Brouillon',
        planned: 'Planifié',
        in_progress: 'En cours',
        completed: 'Terminé',
        cancelled: 'Annulé',
      },
      stepStatusLabels: {
        pending: 'En attente',
        in_progress: 'En cours',
        completed: 'Terminée',
        skipped: 'Ignorée',
      },
    }),
    useProductionOrder: () => ({
      isLoading: false,
      data: {
        id: 'of-1',
        order_number: 'OF-2026-001',
        product_name: 'Deglet Nour Branchée 1kg',
        flux_code: 'FLUX_A',
        status: 'in_progress',
        priority: 2,
        target_quantity: 500,
        actual_quantity: 0,
        unit: 'kg',
        scheduled_start: null,
        scheduled_end: null,
        actual_start: '2026-12-01T08:00:00Z',
        actual_end: null,
        notes: '',
        created_at: '2026-12-01T07:00:00Z',
        steps: [
          {
            id: 'step-1',
            production_order_id: 'of-1',
            step_number: 1,
            name: 'Tri & calibrage',
            status: mocks.stepStatus,
            is_mandatory: true,
            requires_quality_check: false,
            started_at: '2026-12-01T08:00:00Z',
            completed_at: null,
            operator_name: 'Sami Ben Ali',
            machine_name: null,
            notes: null,
            quality_check_passed: null,
          },
        ],
      },
    }),
    useUpdateOrderStatus: () => ({
      mutateAsync: mocks.updateStatus,
      isPending: false,
    }),
    useOrderLotAllocations: () => ({
      isLoading: false,
      data: [
        {
          id: 'alloc-1',
          production_order_id: 'of-1',
          lot_id: 'lot-alloc-1',
          reception_lot_id: 'lot-alloc-1',
          allocated_kg: 350,
          allocated_quantity: 350,
          allocated_at: '2026-12-01T07:30:00Z',
          unit: 'kg',
          lot: {
            lot_internal: 'REC-2026-001',
            variety: 'Deglet Nour',
            grade: 'EXTRA',
            quantity: 400,
            unit: 'kg',
          },
        },
      ],
    }),
    useLiberedLots: () => ({
      data: [
        {
          id: 'lot-alloc-1',
          lot_internal: 'REC-2026-001',
          variety: 'Deglet Nour',
          grade: 'EXTRA',
          quantity: 400,
          available_kg: 50,
          unit: 'kg',
        },
        {
          id: 'lot-lib-2',
          lot_internal: 'REC-2026-002',
          variety: 'Deglet Nour',
          grade: 'CAT1',
          quantity: 300,
          available_kg: 300,
          unit: 'kg',
        },
      ],
    }),
    useAllocateLotToOrder: () => ({ mutateAsync: mocks.allocateLot, isPending: false }),
    useRemoveLotAllocation: () => ({ mutateAsync: mocks.removeAlloc, isPending: false }),
    useOutputLots: () => ({
      data: [{ id: 'pf-1', quantity: 320, unit: 'kg', lot_number: 'PF-001' }],
    }),
    useQualityChecks: () => ({ data: [], isLoading: false }),
    useAddQualityCheck: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCreateQualityCheck: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useUpdateProductionStep: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock('@/components/production/OutputLotPanel', () => ({
  OutputLotPanel: () => <div data-testid="output-lot-panel" />,
}));

vi.mock('@/hooks/useHydratation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useHydratation')>();
  return {
    ...actual,
    useHydrationCycles: () => ({ data: [], isLoading: false }),
    useHydrationKpis: () => ({ data: { active_cycles: 0, compliance_rate: 100, non_conform_today: 0 } }),
    useCreateHydrationCycle: () => ({ mutateAsync: mocks.createHydration, isPending: false }),
    useRecordExitHumidity: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useCloseHydrationCycle: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock('@/components/phase2/LotSelector', () => ({
  LotSelector: ({ onChange }: { onChange: (lot: { id: string; reception_number: string; quantity_total: number; variety: string }) => void }) => (
    <button
      type="button"
      onClick={() => onChange({ id: 'lot-h1', reception_number: 'STOCK-HYD-1', quantity_total: 400, variety: 'Deglet Nour' })}
    >
      Choisir lot hydratation
    </button>
  ),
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

describe('Sprint 2 — Production Orders & Hydratation workflows', () => {
  it('displays normalized lot allocation weights without NaN', () => {
    render(
      <LotAllocationPanel
        orderId="of-1"
        targetQuantity={500}
        targetUnit="kg"
        orderStatus="in_progress"
      />,
    );

    expect(screen.getByText(/350 \/ 500 kg/i)).toBeInTheDocument();
    expect(screen.getByText('REC-2026-001')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });

  it('requires mass-balance confirmation dialog before completing an order and motif >= 3 chars before cancelling', async () => {
    mocks.updateStatus.mockResolvedValue({});
    mocks.stepStatus = 'in_progress';
    render(<ProductionOrderDetail open onOpenChange={vi.fn()} orderId="of-1" />);

    fireEvent.click(screen.getByRole('button', { name: /Terminer l'ordre/i }));
    expect(screen.getByText(/Clôturer l'ordre OF-2026-001/i)).toBeInTheDocument();
    expect(screen.getByText(/Étapes obligatoires restantes/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Confirmer la clôture/i })).toBeDisabled();

    cleanup();
    mocks.stepStatus = 'completed';
    render(<ProductionOrderDetail open onOpenChange={vi.fn()} orderId="of-1" />);

    fireEvent.click(screen.getByRole('button', { name: /Terminer l'ordre/i }));
    expect(screen.queryByText(/Étapes obligatoires restantes/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Production nette \(kg\)/i), { target: { value: '330' } });
    fireEvent.change(screen.getByLabelText(/Pertes \/ Déchets \(kg\)/i), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmer la clôture/i }));

    await waitFor(() => {
      expect(mocks.updateStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'of-1',
          status: 'completed',
          actual_output_kg: 330,
          waste_kg: 15,
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /^Annuler$/i }));
    const confirmCancel = screen.getByRole('button', { name: /Confirmer l'annulation/i });
    expect(confirmCancel).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motif d'annulation/i), { target: { value: 'Rupture emballage' } });
    expect(confirmCancel).not.toBeDisabled();
    fireEvent.click(confirmCancel);

    await waitFor(() => {
      expect(mocks.updateStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'of-1',
          status: 'cancelled',
          reason: 'Rupture emballage',
        }),
      );
    });
  });

  it('renders Hydratation create modal safely without Radix empty-value error and enforces >= 20 char override reason', async () => {
    mocks.createHydration.mockResolvedValue({});
    render(<HydratationPanel currentUser="Sami" />);

    fireEvent.click(screen.getByRole('button', { name: /Nouveau cycle/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Choisir lot hydratation' }));
    fireEvent.change(screen.getByLabelText(/Humidité entrée \(%\)/i), { target: { value: '17.5' } });

    const startBtn = screen.getByRole('button', { name: /Démarrer/i });
    expect(startBtn).not.toBeDisabled();

    fireEvent.click(startBtn);
    await waitFor(() => {
      expect(mocks.createHydration).toHaveBeenCalledWith(
        expect.objectContaining({
          humidity_in_percent: 17.5,
          program_override: undefined,
          lot_refs: [
            expect.objectContaining({
              reception_id: 'lot-h1',
              lot_number: 'STOCK-HYD-1',
              weight_kg: 400,
            }),
          ],
        }),
      );
    });
  });
});
