import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { HomePage } from './HomePage';

vi.mock('./LotJourneyHub', () => ({ LotJourneyHub: () => null }));
vi.mock('@/hooks/useSettings', () => ({ useSiteSettings: () => ({ data: {} }) }));

const known = {
  draftReceptions: 0, waitingQcReceptions: 0, inQcReceptions: 0, releasedReceptions: 0, pendingReceptions: 0,
  inProgressOrders: 0, qualityLots: 0, quarantinedLots: 0, storedLots: 0, activeAlertsCount: 0,
  phase2Active: 0, phase2Waiting: 0, validatedPFLots: 0, activePackagingOrders: 0, pendingShipments: 0,
  coverage: { loading: false, unavailable: [] as string[] },
};

const renderHome = (metrics = known, canInspect = false) =>
  render(<HomePage onNavigate={vi.fn()} accessibleTabs={['home', 'receptions', 'storage']} metrics={metrics} canInspect={canInspect} />);

describe('HomePage', () => {
  it('says nothing is urgent only when every source answered', () => {
    renderHome();
    expect(screen.getByText(/Rien d'urgent/)).toBeInTheDocument();
  });

  it('does not say nothing is urgent while something could not be checked', () => {
    renderHome({ ...known, quarantinedLots: null, coverage: { loading: false, unavailable: ['lots'] } });
    expect(screen.queryByText(/Rien d'urgent/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Impossible de vérifier : lots.');
  });

  it('does not say nothing is urgent while still checking', () => {
    renderHome({ ...known, coverage: { loading: true, unavailable: [] } });
    expect(screen.queryByText(/Rien d'urgent/)).not.toBeInTheDocument();
    expect(screen.getByText(/Vérification du travail/)).toBeInTheDocument();
  });

  it('keeps known work on screen when another source fails', () => {
    renderHome({ ...known, quarantinedLots: 4, activeAlertsCount: null, coverage: { loading: false, unavailable: ['alertes'] } });
    expect(screen.getByText('4 lots en quarantaine')).toBeInTheDocument();
  });

  it('offers QC work only to those who may do it', () => {
    renderHome({ ...known, qualityLots: 3 }, false);
    expect(screen.queryByText(/contrôles QC à faire/)).not.toBeInTheDocument();
  });

  it('gives inspectors their queue', () => {
    renderHome({ ...known, qualityLots: 3 }, true);
    expect(screen.getByText('3 contrôles QC à faire')).toBeInTheDocument();
  });

  it('filters unrelated tasks for triage operators and routes workshop to triage stage', () => {
    const onNavigate = vi.fn();
    render(
      <HomePage
        onNavigate={onNavigate}
        roles={['operateur_triage_ia']}
        accessibleTabs={['home', 'production', 'alerts', 'storage', 'receptions']}
        metrics={{
          ...known,
          activeAlertsCount: 5,
          quarantinedLots: 4,
          draftReceptions: 2,
          phase2Active: 3,
          phase2Waiting: 6,
        }}
        canInspect={false}
      />,
    );

    expect(screen.queryByText(/alertes? active/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/quarantaine/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/brouillon/i)).not.toBeInTheDocument();

    expect(screen.getByRole('heading', { name: /3 lots en attente atelier/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ouvrir/i }));
    expect(onNavigate).toHaveBeenCalledWith('production', { view: 'phase2', module: 'triage' });
  });

  it('keeps packaging operators focused on packaging tasks without global factory alerts', () => {
    const onNavigate = vi.fn();
    render(
      <HomePage
        onNavigate={onNavigate}
        roles={['operateur_conditionnement']}
        accessibleTabs={['home', 'packaging', 'alerts', 'storage']}
        metrics={{
          ...known,
          activeAlertsCount: 4,
          quarantinedLots: 3,
          activePackagingOrders: 2,
        }}
        canInspect={false}
      />,
    );

    expect(screen.queryByText(/alertes? active/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/quarantaine/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /2/ })).toBeInTheDocument();
  });
});
