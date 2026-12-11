import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { NettoyagePanel } from './nettoyage/NettoyagePanel';
import { TriagePanel } from './triage/TriagePanel';

const mocks = vi.hoisted(() => ({
  cleaningClose: vi.fn(),
  triageCreate: vi.fn(),
  triageUpdateWeights: vi.fn(),
  triageClose: vi.fn(),
}));

vi.mock('@/hooks/useNettoyage', () => ({
  useCleaningCycles: () => ({
    data: [{ id: 'cyc-1', cycle_number: 'NET-2026-01', status: 'EN_COURS', program: 'B', lot_number: 'STOCK-1', started_at: '2026-11-04T10:00:00Z' }],
    isLoading: false,
  }),
  useCleaningKpis: () => ({ data: {} }),
  useCreateCleaningCycle: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCloseCleaningCycle: () => ({ mutateAsync: mocks.cleaningClose, isPending: false }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: [{ id: 'stock-one', lot_number: 'STOCK-1', current_quantity: 1000, unit: 'kg', source_reception_id: 'rec-1', variety: 'Deglet Nour' }],
    isLoading: false,
    isError: false,
  }),
}));

vi.mock('@/integrations/mongodb/client', () => ({ apiRequest: vi.fn() }));

vi.mock('@/hooks/useTriage', () => ({
  useTriageSessions: () => ({
    data: [{
      id: 'tri-1',
      session_number: 'TRI-L1-01',
      line: 'L1',
      parent_reception_id: 'lot-1',
      parent_lot_number: 'LOT-TRI-1',
      variety: 'Deglet Nour',
      parent_weight_kg: 1000,
      status: 'EN_COURS',
      worker_count: 6,
      worker_ids: [],
      chef_ligne: 'Ali',
      tape_speed: 'STANDARD',
      weight_extra_kg: 500,
      weight_cat1_kg: 300,
      weight_cat2_kg: 100,
      weight_reject_kg: 60,
      total_sorted_kg: 960,
      extra_percent: 52,
      cat1_percent: 31,
      cat2_percent: 10,
      reject_percent: 6,
      yield_kg_per_hour: 240,
      quality_score_percent: 96,
      started_at: '2026-11-04T08:00:00Z',
    }],
    isLoading: false,
  }),
  useTriageKpis: () => ({ data: {} }),
  useCreateTriageSession: () => ({ mutateAsync: mocks.triageCreate, isPending: false }),
  useUpdateTriageWeights: () => ({ mutateAsync: mocks.triageUpdateWeights, isPending: false }),
  useCloseTriageSession: () => ({ mutateAsync: mocks.triageClose, isPending: false }),
  usePauseResumeTriageSession: () => ({ mutate: vi.fn(), isPending: false }),
  useAddTriageQualityCheck: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTriageSubLots: () => ({ data: [] }),
}));

vi.mock('./LotSelector', () => ({
  LotSelector: ({ onChange }: { onChange: (lot: { id: string; reception_number: string; variety: string; quantity_total: number; supplier_name?: string }) => void }) => (
    <button
      type="button"
      onClick={() => onChange({ id: 'lot-avail-1', reception_number: 'LOT-AVAIL-800', variety: 'Deglet Nour', quantity_total: 800, supplier_name: 'Oasis' })}
    >
      Choisir lot 800 kg
    </button>
  ),
}));
vi.mock('./triage/SubLotLabelPrintDialog', () => ({ SubLotLabelPrintDialog: () => null }));
vi.mock('./triage/FichePaletteDialog', () => ({ FichePaletteDialog: () => null }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(async () => {
  mocks.cleaningClose.mockReset();
  mocks.triageCreate.mockReset();
  mocks.triageUpdateWeights.mockReset();
  mocks.triageClose.mockReset();
  await i18n.changeLanguage('fr');
});

afterEach(cleanup);

describe('Floor smart weights & calculations (Cleaning + Triage)', () => {
  it('prepopulates cleaning input weight from matching stock lot and auto-calculates waste without negative values', () => {
    render(<NettoyagePanel currentUser="Amira" />);
    fireEvent.click(screen.getByRole('button', { name: 'Clôturer' }));

    const inputEl = screen.getByLabelText('Poids entrée (kg)');
    const outputEl = screen.getByLabelText('Poids sortie (kg)');
    const wasteEl = screen.getByLabelText('Poids déchets (kg)');

    expect(inputEl).toHaveValue(1000);

    fireEvent.change(outputEl, { target: { value: '945' } });
    expect(wasteEl).toHaveValue(55);

    fireEvent.click(screen.getByRole('button', { name: /50 %/i }));
    expect(inputEl).toHaveValue(500);
    // Out 945 > In 500: waste clears (never negative) and error alert blocks invalid submission
    expect(wasteEl).toHaveValue(null);
    expect(screen.getByRole('alert')).toHaveTextContent(/ne peut pas dépasser/i);
    expect(screen.getByRole('button', { name: 'Clôturer cycle' })).toBeDisabled();
  });

  it('prepopulates triage lot weight, supports 50% batch chip, and submits edited parent weight', async () => {
    mocks.triageCreate.mockResolvedValue({});
    render(<TriagePanel currentUser="Sami" />);

    fireEvent.click(screen.getByRole('button', { name: /démarrer session/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Choisir lot 800 kg' }));

    const parentWeightInput = screen.getByLabelText(/poids lot \(kg\)/i);
    expect(parentWeightInput).toHaveValue(800);

    fireEvent.click(screen.getByRole('button', { name: /50 % lot/i }));
    expect(parentWeightInput).toHaveValue(400);

    const dialogButtons = screen.getAllByRole('button', { name: /démarrer session/i });
    fireEvent.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() =>
      expect(mocks.triageCreate).toHaveBeenCalledWith(expect.objectContaining({ parent_weight_kg: 400 })),
    );
  });

  it('prepopulates triage close waste gap (parent_weight_kg - sortedTotal) and submits cleanly', async () => {
    mocks.triageClose.mockResolvedValue({});
    render(<TriagePanel currentUser="Sami" />);

    fireEvent.click(screen.getByRole('button', { name: 'Clôturer' }));
    const wasteInput = screen.getByLabelText(/déchets process \(kg\)/i);
    // 1000 - (500 + 300 + 100 + 60) = 40 kg suggested gap
    expect(wasteInput).toHaveValue(40);

    fireEvent.click(screen.getByRole('button', { name: /confirmer clôture/i }));
    await waitFor(() =>
      expect(mocks.triageClose).toHaveBeenCalledWith({ id: 'tri-1', waste_kg: 40 }),
    );
  });
});
