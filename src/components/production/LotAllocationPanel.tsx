import { canWrite } from '@/lib/apiAccess';
import { useAuthContext } from '@/contexts/AuthContext';
import { toast as reportActionFailure } from 'sonner';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, Leaf, PackageCheck, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import {
  useAllocateLotToOrder,
  useLiberedLots,
  useOrderLotAllocations,
  useRemoveLotAllocation,
} from '@/hooks/useProduction';
import { LiberedLot, LotAllocation } from '@/types/production';

const availableKgOf = (lot: LiberedLot) => Number(lot.available_kg ?? lot.quantity ?? 0);
const allocLotIdOf = (alloc: LotAllocation) => String(alloc.reception_lot_id ?? alloc.lot_id ?? '');
const allocQtyOf = (alloc: LotAllocation) => Number(alloc.allocated_quantity ?? alloc.allocated_kg ?? 0);

interface LotAllocationPanelProps {
  orderId: string;
  targetQuantity: number;
  targetUnit: string;
  orderStatus: string;
}

export const LotAllocationPanel = ({
  orderId,
  targetQuantity,
  targetUnit,
  orderStatus,
}: LotAllocationPanelProps) => {
  const { data: allocations = [], isLoading: allocLoading } = useOrderLotAllocations(orderId);
  const { data: liberedLots = [] } = useLiberedLots();

  const allocate = useAllocateLotToOrder();
  const removeAlloc = useRemoveLotAllocation();

  const [addOpen, setAddOpen] = useState(false);
  const [selectedLotId, setSelectedLotId] = useState('');
  const [qty, setQty] = useState('');

  const { roles } = useAuthContext();
  const canAllocate = canWrite(roles, 'productionAllocate');
  const isReadOnly = !canAllocate || orderStatus === 'completed' || orderStatus === 'cancelled';

  // Already-allocated lot IDs — exclude from dropdown
  const allocatedIds = new Set(allocations.map(allocLotIdOf));

  // Available lots not yet allocated
  const available = liberedLots.filter((l) => !allocatedIds.has(l.id) && availableKgOf(l) > 0);

  const selectedLot: LiberedLot | undefined = liberedLots.find((l) => l.id === selectedLotId);
  const selectedAvailableKg = selectedLot ? availableKgOf(selectedLot) : 0;

  const totalAllocated = allocations.reduce((sum, a) => sum + allocQtyOf(a), 0);
  const remainingTargetKg = Math.max(0, Math.round((targetQuantity - totalAllocated) * 100) / 100);
  const allocPct = targetQuantity > 0 ? Math.min(100, Math.round((totalAllocated / targetQuantity) * 100)) : 0;

  // Warn if allocations mix bio and conventional lots
  const bioFlags = allocations.map((a) => a.lot?.bio_declared ?? null).filter((v) => v !== null);
  const mixedBio = bioFlags.length > 1 && new Set(bioFlags).size > 1;

  const handleSelectLot = (lotId: string) => {
    setSelectedLotId(lotId);
    const lot = liberedLots.find((l) => l.id === lotId);
    if (!lot) {
      setQty('');
      return;
    }
    const maxAvail = availableKgOf(lot);
    const suggested = remainingTargetKg > 0 ? Math.min(maxAvail, remainingTargetKg) : maxAvail;
    setQty(suggested > 0 ? String(Math.round(suggested * 100) / 100) : '');
  };

  const handleAdd = () => {
    const parsedQty = parseFloat(qty);
    if (!selectedLot || !Number.isFinite(parsedQty) || parsedQty <= 0) return;
    if (parsedQty > selectedAvailableKg + 0.001) {
      reportActionFailure.error(`Poids supérieur au stock disponible (${selectedAvailableKg} ${selectedLot.unit}).`);
      return;
    }
    void allocate.mutateAsync({
        production_order_id: orderId,
        reception_lot_id: selectedLot.id,
        allocated_quantity: parsedQty,
        unit: selectedLot.unit,
        lot_snapshot: {
          lot_internal: selectedLot.lot_internal,
          lot_supplier: selectedLot.lot_supplier,
          quantity: selectedAvailableKg,
          bio_declared: selectedLot.bio_declared,
          variety: selectedLot.variety,
          reception_number: selectedLot.reception_number,
          supplier_name: selectedLot.supplier_name,
        },
      }).then(() => {
          setSelectedLotId('');
          setQty('');
          setAddOpen(false);
        }).catch(error => reportActionFailure.error(error instanceof Error ? error.message : 'Action indisponible'));
  };

  return (
    <div className="space-y-3">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PackageCheck className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-semibold text-foreground">Lots MP alloués</span>
          <Badge variant="outline" className="rounded-full px-2 py-0.5 text-xs">
            {allocations.length}
          </Badge>
        </div>
        {!isReadOnly && (
          <Button size="sm" variant="outline" className="min-h-11 gap-1.5 px-3 text-sm" onClick={() => setAddOpen((v) => !v)}>
            <Plus className="h-4 w-4" />
            Ajouter un lot
          </Button>
        )}
      </div>

      {/* RG-M5 gate banner — shown when order is planned but has no allocations */}
      {orderStatus === 'planned' && allocations.length === 0 && !allocLoading && (
        <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>
            <strong>RG-M5</strong> — Aucun lot libéré alloué. Allouez au moins un lot MP avant de lancer la production.
          </span>
        </div>
      )}

      {/* Mixed bio warning */}
      {mixedBio && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>Mélange de lots BIO et conventionnels détecté — vérifiez la conformité de l'ordre.</span>
        </div>
      )}

      {/* Add-lot inline form */}
      {addOpen && !isReadOnly && (
        <Card className="border-dashed">
          <CardContent className="p-4 space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Lot libéré *</Label>
              <Select value={selectedLotId} onValueChange={handleSelectLot}>
                <SelectTrigger className="h-11 text-sm">
                  <SelectValue placeholder="Sélectionner un lot" />
                </SelectTrigger>
                <SelectContent>
                  {available.length === 0 && (
                    <SelectItem value="__none__" disabled>Aucun lot libéré disponible</SelectItem>
                  )}
                  {available.map((lot) => (
                    <SelectItem key={lot.id} value={lot.id}>
                      <span className="flex items-center gap-2">
                        {lot.bio_declared && <Leaf className="h-3 w-3 text-emerald-600" />}
                        <span className="font-mono">{lot.lot_internal ?? lot.lot_supplier}</span>
                        {lot.reception_number && (
                          <span className="text-muted-foreground text-xs">· {lot.reception_number}</span>
                        )}
                        <span className="text-muted-foreground text-xs">· {availableKgOf(lot)} {lot.unit} dispo</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedLot && (
              <div className="rounded bg-muted/40 px-3 py-2 text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 items-center">
                {selectedLot.supplier_name && <span>Fournisseur: <strong>{selectedLot.supplier_name}</strong></span>}
                {selectedLot.variety && <span>Variété: <strong>{selectedLot.variety}</strong></span>}
                <span>Stock disponible: <strong className="text-foreground">{selectedAvailableKg} {selectedLot.unit}</strong></span>
                {selectedLot.bio_declared && (
                  <Badge className="gap-1 bg-emerald-600 text-white text-xs py-0"><Leaf className="h-2.5 w-2.5" />BIO</Badge>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs">Quantité allouée *</Label>
                {selectedLot && selectedAvailableKg > 0 && (
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-9 text-xs"
                      onClick={() => setQty(String(selectedAvailableKg))}
                    >
                      100 % ({selectedAvailableKg})
                    </Button>
                    {remainingTargetKg > 0 && remainingTargetKg < selectedAvailableKg && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-9 text-xs"
                        onClick={() => setQty(String(remainingTargetKg))}
                      >
                        Reste cible ({remainingTargetKg})
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  max={selectedLot ? selectedAvailableKg : undefined}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="h-11 text-base font-semibold tabular-nums"
                  placeholder="0.00"
                />
                <span className="flex items-center text-sm text-muted-foreground pe-1">
                  {selectedLot?.unit ?? targetUnit}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" className="min-h-11 px-4 text-sm" onClick={() => { setAddOpen(false); setSelectedLotId(''); setQty(''); }}>
                Annuler
              </Button>
              <Button
                size="sm"
                className="min-h-11 px-4 text-sm font-semibold"
                onClick={handleAdd}
                disabled={!selectedLotId || !qty || parseFloat(qty) <= 0 || allocate.isPending}
              >
                {allocate.isPending ? 'Allocation...' : 'Allouer'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Allocated lots list */}
      {allocations.length > 0 ? (
        <div className="space-y-2">
          {allocations.map((alloc) => (
            <div
              key={alloc.id}
              className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {alloc.lot?.bio_declared && <Leaf className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                <div className="min-w-0">
                  <p className="font-mono text-sm font-medium truncate">
                    {alloc.lot?.lot_internal ?? alloc.lot?.lot_supplier ?? allocLotIdOf(alloc)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {alloc.lot?.reception_number && `${alloc.lot.reception_number} · `}
                    {alloc.lot?.supplier_name && `${alloc.lot.supplier_name} · `}
                    {alloc.lot?.variety && `${alloc.lot.variety}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm font-semibold tabular-nums">{allocQtyOf(alloc)} {alloc.unit}</span>
                {!isReadOnly && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Retirer ce lot"
                    className="h-11 w-11 text-muted-foreground hover:text-destructive"
                    onClick={() => void removeAlloc.mutateAsync({ allocationId: alloc.id, production_order_id: orderId }).catch(error => reportActionFailure.error(error instanceof Error ? error.message : 'Action indisponible'))}
                    disabled={removeAlloc.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        !allocLoading && (
          <p className="text-sm text-muted-foreground py-2">Aucun lot alloué.</p>
        )
      )}

      {/* Allocated vs target progress */}
      {allocations.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/20 px-3 py-2.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
            <span>Alloué vs cible</span>
            <span className="font-semibold text-foreground">
              {totalAllocated} / {targetQuantity} {targetUnit} ({allocPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${allocPct >= 100 ? 'bg-emerald-500' : 'bg-blue-500'}`}
              style={{ width: `${allocPct}%` }}
            />
          </div>
          {allocPct < 100 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Manque: {(targetQuantity - totalAllocated).toFixed(2)} {targetUnit}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
