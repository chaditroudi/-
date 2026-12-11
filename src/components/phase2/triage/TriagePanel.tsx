import { useState } from 'react';
import {
  useTriageSessions,
  useTriageKpis,
  useCreateTriageSession,
  useUpdateTriageWeights,
  useCloseTriageSession,
  usePauseResumeTriageSession,
  useAddTriageQualityCheck,
  useTriageSubLots,
} from '@/hooks/useTriage';
import { SubLotLabelPrintDialog } from './SubLotLabelPrintDialog';
import { FichePaletteDialog } from './FichePaletteDialog';
import { LotSelector } from '../LotSelector';
import { AvailableLot } from '@/hooks/useAvailableLotsForPhase2';
import {
  TriageSession,
  TriageLine,
  TapeSpeed,
} from '@/types/phase2';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

import { Separator } from '@/components/ui/separator';
import { Plus, Loader2, Pause, Play, CheckSquare, Package, Printer } from 'lucide-react';

import { fr } from 'date-fns/locale';
import { SummaryStrip } from '@/components/shared/SummaryStrip';

const roundTriageKg = (value: number) => Math.round(value * 100) / 100;

const GRADE_LABEL_CLASSES = {
  extra: 'text-emerald-700',
  cat1: 'text-blue-700',
  cat2: 'text-amber-700',
  reject: 'text-red-700',
} as const;

const STATUS_STYLE = {
  EN_COURS: 'bg-amber-100 text-amber-700',
  PAUSE: 'bg-gray-100 text-gray-700',
  TERMINE: 'bg-green-100 text-green-700',
  INCIDENT: 'bg-red-100 text-red-700',
};

const GRADE_COLORS = {
  EXTRA: 'bg-emerald-100 text-emerald-800',
  CATEGORIE_I: 'bg-blue-100 text-blue-800',
  CATEGORIE_II: 'bg-amber-100 text-amber-800',
  REJETE: 'bg-red-100 text-red-800',
};

export function TriagePanel({ currentUser = 'Utilisateur' }: { currentUser?: string }) {
  const { data: sessions = [], isLoading } = useTriageSessions();
  const { data: kpis } = useTriageKpis();
  const createSession = useCreateTriageSession();
  const updateWeights = useUpdateTriageWeights();
  const closeSession = useCloseTriageSession();
  const pauseResume = usePauseResumeTriageSession();
  const addQCCheck = useAddTriageQualityCheck();

  const [showCreate, setShowCreate] = useState(false);
  const [selectedLot, setSelectedLot] = useState<AvailableLot | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [qcSessionId, setQcSessionId] = useState<string | null>(null);
  const [labelSession, setLabelSession] = useState<TriageSession | null>(null);
  const { data: labelSubLots = [] } = useTriageSubLots(labelSession?.id ?? null);
  const [ficheSession, setFicheSession] = useState<TriageSession | null>(null);
  const { data: ficheSubLots = [] } = useTriageSubLots(ficheSession?.id ?? null);
  const [closeSessionId, setCloseSessionId] = useState<string | null>(null);
  const [closeWasteKg, setCloseWasteKg] = useState('');

  const active = sessions.filter((s) => ['EN_COURS', 'PAUSE'].includes(s.status));
  const recent = sessions.filter((s) => s.status === 'TERMINE').slice(0, 8);

  // Create form
  const [createForm, setCreateForm] = useState({
    line: 'L1' as TriageLine,
    lot_number: '',
    parent_weight_kg: '',
    worker_count: '6',
    chef_ligne: currentUser,
    tape_speed: 'STANDARD' as TapeSpeed,
  });

  // Weights form (for active session)
  const [weightsForm, setWeightsForm] = useState({
    extra: '', cat1: '', cat2: '', reject: '',
  });

  // QC form
  const [qcForm, setQcForm] = useState({
    sample_weight_kg: '1',
    extra_err: '0', cat1_err: '0', cat2_err: '0', reject_err: '0',
    inspector: currentUser, notes: '',
  });

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const closeSessionObj = sessions.find((s) => s.id === closeSessionId) ?? null;

  const parsePositiveNumber = (raw: string) => {
    const n = Number(raw);
    return raw.trim() !== '' && Number.isFinite(n) ? n : null;
  };

  const createWeightNum = parsePositiveNumber(createForm.parent_weight_kg);
  const canSubmitCreate =
    !createSession.isPending &&
    Boolean(selectedLot || createForm.lot_number.trim()) &&
    createWeightNum != null &&
    createWeightNum > 0;

  const handleCreate = async () => {
    const parentWeight = createWeightNum ?? selectedLot?.quantity_total ?? 0;
    if (!(parentWeight > 0)) return;
    await createSession.mutateAsync({
      line: createForm.line,
      parent_reception_id: selectedLot?.id ?? '',
      parent_lot_number: selectedLot?.reception_number ?? createForm.lot_number,
      variety: selectedLot?.variety ?? null,
      parent_weight_kg: parentWeight,
      worker_count: Number(createForm.worker_count) || 1,
      worker_ids: [],
      chef_ligne: createForm.chef_ligne,
      tape_speed: createForm.tape_speed,
      created_by: currentUser,
    });
    setShowCreate(false);
    setSelectedLot(null);
    setCreateForm({ line: 'L1', lot_number: '', parent_weight_kg: '', worker_count: '6', chef_ligne: currentUser, tape_speed: 'STANDARD' });
  };

  const weightKeys = ['extra', 'cat1', 'cat2', 'reject'] as const;
  const typedWeightsTotal = roundTriageKg(
    weightKeys.reduce((sum, key) => sum + (Number(weightsForm[key]) || 0), 0),
  );
  const hasNegativeGradeWeight = weightKeys.some((key) => {
    const raw = weightsForm[key].trim();
    return raw !== '' && (!Number.isFinite(Number(raw)) || Number(raw) < 0);
  });
  const activeWeightRemaining =
    activeSession && activeSession.parent_weight_kg > 0
      ? roundTriageKg(activeSession.parent_weight_kg - typedWeightsTotal)
      : null;

  const closeSortedTotal = closeSessionObj
    ? roundTriageKg(
        closeSessionObj.weight_extra_kg +
          closeSessionObj.weight_cat1_kg +
          closeSessionObj.weight_cat2_kg +
          closeSessionObj.weight_reject_kg,
      )
    : 0;
  const closeSuggestedWaste =
    closeSessionObj && closeSessionObj.parent_weight_kg > 0
      ? Math.max(0, roundTriageKg(closeSessionObj.parent_weight_kg - closeSortedTotal))
      : 0;
  const closeWasteNum = closeWasteKg.trim() === '' ? 0 : Number(closeWasteKg);
  const closeHasNegativeWaste = closeWasteKg.trim() !== '' && (!Number.isFinite(closeWasteNum) || closeWasteNum < 0);
  const closeBalanceGap =
    closeSessionObj && closeSessionObj.parent_weight_kg > 0 && Number.isFinite(closeWasteNum)
      ? roundTriageKg(closeSessionObj.parent_weight_kg - closeSortedTotal - closeWasteNum)
      : null;

  const handleUpdateWeights = async () => {
    if (!activeSession) return;
    await updateWeights.mutateAsync({
      id: activeSession.id,
      weight_extra_kg: Number(weightsForm.extra) || 0,
      weight_cat1_kg: Number(weightsForm.cat1) || 0,
      weight_cat2_kg: Number(weightsForm.cat2) || 0,
      weight_reject_kg: Number(weightsForm.reject) || 0,
      started_at: activeSession.started_at,
    });
    setActiveSessionId(null); // auto-close after save
  };

  const handleQCCheck = async () => {
    if (!qcSessionId) return;
    await addQCCheck.mutateAsync({
      session_id: qcSessionId,
      inspector_name: qcForm.inspector,
      sample_weight_kg: Number(qcForm.sample_weight_kg),
      extra_error_count: Number(qcForm.extra_err),
      cat1_error_count: Number(qcForm.cat1_err),
      cat2_error_count: Number(qcForm.cat2_err),
      reject_error_count: Number(qcForm.reject_err),
      notes: qcForm.notes || undefined,
    });
    setQcSessionId(null);
  };

  return (
    <div className="space-y-4">
      <SummaryStrip items={[
        { label: 'Lignes actives (L1 à L4)', value: kpis?.active_count ?? active.length },
        { label: 'Extra moyen', value: kpis?.avg_extra_pct != null ? `${kpis.avg_extra_pct} %` : '—', tone: 'good' },
        { label: 'Rejet moyen', value: kpis?.avg_reject_pct != null ? `${kpis.avg_reject_pct} %` : '—', tone: (kpis?.avg_reject_pct ?? 0) > 10 ? 'bad' : 'default' },
        { label: 'Volume trié', value: kpis?.total_sorted_kg != null ? `${kpis.total_sorted_kg.toLocaleString('fr-TN')} kg` : '—' },
      ]} />

      {/* Active sessions */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold">Sessions actives ({active.length})</CardTitle>
            <Button size="lg" className="min-h-12 font-semibold" onClick={() => setShowCreate(true)}>
              <Plus className="h-5 w-5 me-1.5" />
              Démarrer session
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="text-sm text-muted-foreground py-4 text-center">Chargement…</div>
          ) : active.length === 0 ? (
            <div className="text-sm text-muted-foreground py-4 text-center">Aucune session de triage en cours.</div>
          ) : (
            <div className="divide-y">
              {active.map((s) => (
                <SessionRow
                  key={s.id}
                  session={s}
                  onOpen={() => {
                    setActiveSessionId(s.id);
                    setWeightsForm({
                      extra: String(s.weight_extra_kg),
                      cat1: String(s.weight_cat1_kg),
                      cat2: String(s.weight_cat2_kg),
                      reject: String(s.weight_reject_kg),
                    });
                  }}
                  onPauseResume={() => pauseResume.mutate({ id: s.id, action: s.status === 'EN_COURS' ? 'PAUSE' : 'RESUME' })}
                  onQC={() => { setQcSessionId(s.id); setQcForm(p => ({ ...p, inspector: currentUser })); }}
                  onClose={() => {
                    const sortedTotal = roundTriageKg(
                      s.weight_extra_kg + s.weight_cat1_kg + s.weight_cat2_kg + s.weight_reject_kg,
                    );
                    const suggestedWaste =
                      s.parent_weight_kg > 0
                        ? Math.max(0, roundTriageKg(s.parent_weight_kg - sortedTotal))
                        : 0;
                    setCloseSessionId(s.id);
                    setCloseWasteKg(String(suggestedWaste));
                  }}
                  onLabels={() => setLabelSession(s)}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* History */}
      {recent.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Sessions récentes</CardTitle></CardHeader>
          <CardContent>
            <div className="divide-y">
              {recent.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center gap-3 text-sm">
                  <span className="font-mono text-xs">{s.session_number}</span>
                  <Badge className="text-xs bg-green-100 text-green-700">Terminé</Badge>
                  <span className="text-xs text-muted-foreground">Lot {s.parent_lot_number}</span>
                  <span className="text-xs text-emerald-600">{s.extra_percent}% Extra</span>
                  <span className={`text-xs ${s.reject_percent > 10 ? 'text-red-600' : 'text-muted-foreground'}`}>
                    {s.reject_percent}% rejet
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="ms-auto h-6 gap-1 text-xs border-green-300 text-green-700 hover:bg-green-50"
                    onClick={() => setFicheSession(s)}
                  >
                    <Printer className="h-3 w-3" />
                    Fiche Palette
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Nouvelle session de triage</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {/* Line — chip buttons instead of dropdown */}
            <div className="space-y-1">
              <Label className="text-xs">Ligne</Label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['L1', 'L2', 'L3', 'L4'] as TriageLine[]).map((line) => (
                  <button
                    key={line}
                    type="button"
                    onClick={() => setCreateForm(p => ({ ...p, line }))}
                    className={`rounded-xl border-2 py-2 text-sm font-bold transition-all ${
                      createForm.line === line
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:border-primary/50'
                    }`}
                  >
                    {line}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Lot parent</Label>
              <LotSelector
                value={selectedLot?.id ?? null}
                onChange={(lot) => {
                  setSelectedLot(lot);
                  setCreateForm((p) => ({
                    ...p,
                    parent_weight_kg:
                      lot && lot.quantity_total > 0 ? String(roundTriageKg(lot.quantity_total)) : '',
                  }));
                }}
                placeholder="Sélectionner un lot disponible…"
              />
              {!selectedLot && (
                <Input
                  className="mt-1 text-base h-12"
                  value={createForm.lot_number}
                  onChange={(e) => setCreateForm(p => ({ ...p, lot_number: e.target.value }))}
                  placeholder="Ou saisir N° lot manuellement"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="triage-parent-weight" className="text-xs">Poids lot (kg)</Label>
                <Input
                  id="triage-parent-weight"
                  type="number"
                  min={0}
                  step="0.1"
                  inputMode="decimal"
                  className="h-12 text-lg font-semibold tabular-nums"
                  value={createForm.parent_weight_kg}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCreateForm(p => ({ ...p, parent_weight_kg: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="triage-worker-count" className="text-xs">Opérateurs</Label>
                <Input
                  id="triage-worker-count"
                  type="number"
                  min="1"
                  max="12"
                  inputMode="numeric"
                  className="h-12 text-lg font-semibold tabular-nums"
                  value={createForm.worker_count}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCreateForm(p => ({ ...p, worker_count: e.target.value }))}
                />
              </div>
            </div>
            {selectedLot && selectedLot.quantity_total > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/20 bg-accent/50 px-3 py-2 text-xs">
                <span className="font-medium text-foreground">
                  Stock disponible : {roundTriageKg(selectedLot.quantity_total)} kg
                </span>
                <div className="ms-auto flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-10 font-semibold"
                    onClick={() =>
                      setCreateForm((p) => ({
                        ...p,
                        parent_weight_kg: String(roundTriageKg(selectedLot.quantity_total)),
                      }))
                    }
                  >
                    100 % lot
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-10 font-semibold"
                    onClick={() =>
                      setCreateForm((p) => ({
                        ...p,
                        parent_weight_kg: String(roundTriageKg(selectedLot.quantity_total * 0.5)),
                      }))
                    }
                  >
                    50 % lot
                  </Button>
                </div>
              </div>
            )}

            {/* Tape speed — chip buttons instead of dropdown */}
            <div className="space-y-1">
              <Label className="text-xs">Vitesse tapis</Label>
              <div className="flex gap-1.5">
                {([
                  { value: 'LENT', label: 'Lent' },
                  { value: 'STANDARD', label: 'Standard' },
                  { value: 'RAPIDE', label: 'Rapide' },
                ] as const).map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setCreateForm(p => ({ ...p, tape_speed: value }))}
                    className={`min-h-11 flex-1 rounded-xl border-2 py-2 text-xs font-semibold transition-all ${
                      createForm.tape_speed === value
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:border-primary/50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Chef de ligne</Label>
              <Input className="h-11 text-base" value={createForm.chef_ligne} onChange={(e) => setCreateForm(p => ({ ...p, chef_ligne: e.target.value }))} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" className="min-h-11" onClick={() => setShowCreate(false)}>Annuler</Button>
            <Button className="min-h-12 font-semibold" onClick={handleCreate} disabled={!canSubmitCreate}>
              {createSession.isPending && <Loader2 className="h-4 w-4 me-2 animate-spin" />}
              Démarrer session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Weight update dialog */}
      <Dialog open={!!activeSession} onOpenChange={(v) => { if (!v) setActiveSessionId(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mise à jour poids — {activeSession?.session_number}</DialogTitle>
          </DialogHeader>
          {activeSession && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {([['extra', 'Extra (-EX)'], ['cat1', 'Catégorie I (-C1)'], ['cat2', 'Catégorie II (-C2)'], ['reject', 'Rejet (-RJ)']] as const).map(([key, label]) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`triage-weight-${key}`} className={`text-sm font-medium ${GRADE_LABEL_CLASSES[key]}`}>{label} (kg)</Label>
                    <Input
                      id={`triage-weight-${key}`}
                      type="number"
                      min={0}
                      step="0.1"
                      inputMode="decimal"
                      className="h-14 text-2xl font-semibold tabular-nums"
                      value={weightsForm[key]}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setWeightsForm(p => ({ ...p, [key]: e.target.value }))}
                      placeholder="0"
                    />
                  </div>
                ))}
              </div>
              <div className="rounded-xl border bg-muted/40 p-3 text-sm space-y-1">
                <div>
                  Total trié : <strong className="tabular-nums">{typedWeightsTotal} kg</strong>
                  {activeSession.parent_weight_kg > 0 && (
                    <span className="text-muted-foreground"> / {roundTriageKg(activeSession.parent_weight_kg)} kg lot</span>
                  )}
                </div>
                {activeWeightRemaining != null && (
                  <div
                    role={activeWeightRemaining < 0 ? 'alert' : 'status'}
                    className={
                      activeWeightRemaining < 0
                        ? 'font-medium text-destructive'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {activeWeightRemaining < 0
                      ? `Attention : dépassement de ${Math.abs(activeWeightRemaining)} kg par rapport au lot d'entrée.`
                      : activeWeightRemaining === 0
                        ? 'Répartition complète du lot (0 kg restant).'
                        : `Reste non réparti / pertes potentielles : ${activeWeightRemaining} kg`}
                  </div>
                )}
              </div>
              {hasNegativeGradeWeight && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  Les poids saisis doivent être positifs ou nuls (≥ 0 kg).
                </p>
              )}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" className="min-h-11" onClick={() => setActiveSessionId(null)}>Fermer</Button>
            <Button className="min-h-12 font-semibold" onClick={handleUpdateWeights} disabled={updateWeights.isPending || hasNegativeGradeWeight}>
              {updateWeights.isPending && <Loader2 className="h-4 w-4 me-2 animate-spin" />}
              Enregistrer poids
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* QC check dialog */}
      <Dialog open={!!qcSessionId} onOpenChange={(v) => { if (!v) setQcSessionId(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Contrôle qualité triage</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground">Prélever 1 kg par bac, compter les erreurs de tri (dattes dans le mauvais bac)</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Inspecteur</Label>
                <Input value={qcForm.inspector} onChange={(e) => setQcForm(p => ({ ...p, inspector: e.target.value }))} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Poids échantillon (kg)</Label>
                <Input type="number" step="0.1" value={qcForm.sample_weight_kg} onChange={(e) => setQcForm(p => ({ ...p, sample_weight_kg: e.target.value }))} />
              </div>
            </div>
            <Separator />
            <div className="text-xs font-semibold text-muted-foreground">Erreurs de tri (nb dattes mal classées)</div>
            {([['extra_err', 'Extra', 'emerald'], ['cat1_err', 'Cat. I', 'blue'], ['cat2_err', 'Cat. II', 'amber'], ['reject_err', 'Rejet', 'red']] as const).map(([key, label]) => (
              <div key={key} className="flex items-center gap-3">
                <Label className="text-xs w-16">{label}</Label>
                <Input type="number" min="0" value={qcForm[key as keyof typeof qcForm]} onFocus={(e) => e.target.select()} onChange={(e) => setQcForm(p => ({ ...p, [key]: e.target.value }))} className="w-24" />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setQcSessionId(null)}>Annuler</Button>
            <Button onClick={handleQCCheck} disabled={addQCCheck.isPending}>
              {addQCCheck.isPending && <Loader2 className="h-4 w-4 me-2 animate-spin" />}
              Enregistrer contrôle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Close triage — declare unaccounted waste (Wave B) */}
      <Dialog open={!!closeSessionId} onOpenChange={(v) => { if (!v) setCloseSessionId(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Clôturer triage{closeSessionObj ? ` — ${closeSessionObj.session_number}` : ''}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Les grades (Extra / Cat.I / Cat.II / Rejeté) sont déjà comptés. Vérifiez les
            <strong> pertes process</strong> non classées (kg) avant clôture.
          </p>
          {closeSessionObj && (
            <dl className="grid grid-cols-3 gap-2 rounded-xl border bg-muted/40 p-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Entrée lot</dt>
                <dd className="font-semibold tabular-nums">{roundTriageKg(closeSessionObj.parent_weight_kg)} kg</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Total trié</dt>
                <dd className="font-semibold tabular-nums">{closeSortedTotal} kg</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Écart suggéré</dt>
                <dd className="font-semibold tabular-nums">{closeSuggestedWaste} kg</dd>
              </div>
            </dl>
          )}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="triage-close-waste" className="text-sm font-medium">Déchets process (kg)</Label>
              <div className="flex gap-1.5">
                {closeSuggestedWaste > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-9 font-semibold"
                    onClick={() => setCloseWasteKg(String(closeSuggestedWaste))}
                  >
                    Écart ({closeSuggestedWaste} kg)
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-9"
                  onClick={() => setCloseWasteKg('0')}
                >
                  0 kg
                </Button>
              </div>
            </div>
            <Input
              id="triage-close-waste"
              type="number"
              min={0}
              step="0.1"
              inputMode="decimal"
              className="h-14 text-2xl font-semibold tabular-nums"
              value={closeWasteKg}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setCloseWasteKg(e.target.value)}
              placeholder="0"
            />
            {closeHasNegativeWaste && (
              <p role="alert" className="text-sm font-medium text-destructive">
                Les déchets process doivent être positifs ou nuls (≥ 0 kg).
              </p>
            )}
            {!closeHasNegativeWaste && closeBalanceGap != null && (
              <p
                role={Math.abs(closeBalanceGap) > 0.05 ? 'alert' : 'status'}
                className={
                  Math.abs(closeBalanceGap) <= 0.05
                    ? 'rounded-xl border border-primary/30 bg-accent px-3 py-2 text-xs font-medium'
                    : 'rounded-xl border border-warning/30 bg-sand px-3 py-2 text-xs font-medium'
                }
              >
                {Math.abs(closeBalanceGap) <= 0.05
                  ? 'Bilan matière équilibré (entrée = trié + pertes).'
                  : `Écart bilan : ${closeBalanceGap} kg (entrée − trié − pertes).`}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" className="min-h-11" onClick={() => setCloseSessionId(null)}>Annuler</Button>
            <Button
              className="min-h-12 font-semibold"
              disabled={closeSession.isPending || !closeSessionId || closeHasNegativeWaste}
              onClick={async () => {
                if (!closeSessionId) return;
                await closeSession.mutateAsync({
                  id: closeSessionId,
                  waste_kg: closeWasteKg.trim() === '' ? 0 : Number(closeWasteKg),
                });
                setCloseSessionId(null);
              }}
            >
              {closeSession.isPending && <Loader2 className="h-4 w-4 me-2 animate-spin" />}
              Confirmer clôture
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sub-lot label print dialog */}
      <SubLotLabelPrintDialog
        open={!!labelSession}
        onOpenChange={(v) => { if (!v) setLabelSession(null); }}
        subLots={labelSubLots}
        sessionNumber={labelSession?.session_number ?? ''}
      />

      {/* Fiche Palette PSF dialog */}
      {ficheSession && (
        <FichePaletteDialog
          open={!!ficheSession}
          onOpenChange={(v) => { if (!v) setFicheSession(null); }}
          session={ficheSession}
          subLots={ficheSubLots.map((sl: any) => ({
            sublot_number: sl.sublot_number,
            grade: sl.grade,
            weight_kg: sl.weight_kg,
            unit_count: sl.unit_count,
          }))}
        />
      )}
    </div>
  );
}

function SessionRow({
  session,
  onOpen,
  onPauseResume,
  onQC,
  onClose,
  onLabels,
}: {
  session: TriageSession;
  onOpen: () => void;
  onPauseResume: () => void;
  onQC: () => void;
  onClose: () => void;
  onLabels: () => void;
}) {
  const { data: subLots = [] } = useTriageSubLots(session.status === 'TERMINE' ? session.id : null);
  const total = session.weight_extra_kg + session.weight_cat1_kg + session.weight_cat2_kg + session.weight_reject_kg;

  return (
    <div className="py-3 space-y-2">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm font-semibold">{session.session_number}</span>
            <Badge className={`text-xs ${STATUS_STYLE[session.status]}`}>
              {session.status === 'EN_COURS' ? 'En cours' : session.status === 'PAUSE' ? 'Pause' : session.status}
            </Badge>
            {session.status === 'EN_COURS' && <span className="text-xs text-amber-600 animate-pulse font-semibold">● LIVE</span>}
          </div>
          <div className="text-xs text-muted-foreground mt-0.5 flex gap-3 flex-wrap">
            <span>Ligne {session.line} · {session.worker_count} ops · Tapis {session.tape_speed.toLowerCase()}</span>
            <span>Lot {session.parent_lot_number}</span>
            {session.yield_kg_per_hour != null && <span>Cadence: {session.yield_kg_per_hour} kg/h</span>}
            {session.quality_score_percent != null && (
              <span className={session.quality_score_percent < 90 ? 'text-red-600 font-semibold' : 'text-green-600'}>
                Qualité: {session.quality_score_percent}%
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-2 shrink-0 flex-wrap justify-end">
          <Button size="sm" variant="ghost" className="min-h-11 min-w-11 px-3" aria-label={session.status === 'EN_COURS' ? 'Pause' : 'Reprendre'} onClick={onPauseResume}>
            {session.status === 'EN_COURS' ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button size="sm" variant="ghost" className="min-h-11 min-w-11 px-3" aria-label="Contrôle qualité" onClick={onQC} title="Contrôle qualité">
            <CheckSquare className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" className="min-h-11 px-4 text-sm font-medium" onClick={onOpen}>Poids</Button>
          <Button size="sm" className="min-h-11 px-4 text-sm font-semibold" onClick={onClose}>Clôturer</Button>
        </div>
      </div>

      {/* Grade weight bar */}
      {total > 0 && (
        <div className="space-y-1">
          <div className="h-2 flex rounded overflow-hidden gap-px">
            {session.extra_percent > 0 && <div className="bg-emerald-400" style={{ width: `${session.extra_percent}%` }} title={`Extra: ${session.extra_percent}%`} />}
            {session.cat1_percent > 0 && <div className="bg-blue-400" style={{ width: `${session.cat1_percent}%` }} title={`Cat I: ${session.cat1_percent}%`} />}
            {session.cat2_percent > 0 && <div className="bg-amber-400" style={{ width: `${session.cat2_percent}%` }} title={`Cat II: ${session.cat2_percent}%`} />}
            {session.reject_percent > 0 && <div className="bg-red-400" style={{ width: `${session.reject_percent}%` }} title={`Rejet: ${session.reject_percent}%`} />}
          </div>
          <div className="flex gap-3 text-xs">
            <span className="text-emerald-700">Ex {session.extra_percent}%</span>
            <span className="text-blue-700">C1 {session.cat1_percent}%</span>
            <span className="text-amber-700">C2 {session.cat2_percent}%</span>
            <span className={`${session.reject_percent > 10 ? 'text-red-700 font-semibold' : 'text-red-600'}`}>RJ {session.reject_percent}%{session.reject_percent > 10 ? ' ⚠' : ''}</span>
            <span className="text-muted-foreground ms-auto">{total.toFixed(1)} kg trié</span>
          </div>
        </div>
      )}

      {/* Sub-lots (shown after close) */}
      {subLots.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          {subLots.map((sl) => (
            <div key={sl.id} className={`rounded px-2 py-1 text-xs ${GRADE_COLORS[sl.grade]}`}>
              <Package className="h-3 w-3 inline me-1" />
              {sl.lot_number} — {sl.weight_kg} kg
            </div>
          ))}
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs ms-auto" onClick={onLabels}>
            <Printer className="h-3 w-3 me-1" />
            Étiquettes QR
          </Button>
        </div>
      )}
    </div>
  );
}
