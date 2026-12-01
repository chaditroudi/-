import { DataState } from '@/components/shared/DataState';
import { useState, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Plus, Search, Pencil, Trash2, Mail, Phone,
} from 'lucide-react';
import {
  useCustomers, useCreateCustomer, useUpdateCustomer, useDeleteCustomer,
} from '@/hooks/useCustomers';
import { CustomerDialog } from './CustomerDialog';
import type { Customer } from '@/types/customer';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { SummaryStrip } from '@/components/shared/SummaryStrip';
const COUNTRY_BADGE: Record<string, string> = {
  EU:  'bg-blue-50 text-blue-700 border-blue-200',
  USA: 'bg-red-50 text-red-700 border-red-200',
  SA:  'bg-green-50 text-green-700 border-green-200',
};
const COUNTRY_LABEL: Record<string, string> = { EU: '🇪🇺 EU', USA: '🇺🇸 USA', SA: '🇸🇦 SA' };
const LANG_LABEL:    Record<string, string> = { fr: 'FR', en: 'EN', ar: 'AR' };

export default function CustomersDashboard() {
  const [search,       setSearch]       = useState('');
  const [filterCountry, setFilterCountry] = useState<string>('all');
  const [filterActive,  setFilterActive]  = useState<'all' | 'active' | 'inactive'>('active');
  const [dialogOpen,   setDialogOpen]   = useState(false);
  const [editing,      setEditing]      = useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);

  const customerSource = useCustomers({ activeOnly: false });
  const { data: customers = [], isLoading } = customerSource;
  const createCustomer = useCreateCustomer();
  const updateCustomer = useUpdateCustomer();
  const deleteCustomer = useDeleteCustomer();

  const filtered = useMemo(() => {
    let list = customers;
    if (filterCountry !== 'all') list = list.filter((c) => c.country === filterCountry);
    if (filterActive === 'active')   list = list.filter((c) => c.is_active);
    if (filterActive === 'inactive') list = list.filter((c) => !c.is_active);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((c) =>
        c.name.toLowerCase().includes(q) ||
        (c.contact_name ?? '').toLowerCase().includes(q) ||
        (c.contact_email ?? '').toLowerCase().includes(q) ||
        (c.code ?? '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [customers, search, filterCountry, filterActive]);

  const stats = useMemo(() => ({
    total:    customers.length,
    active:   customers.filter((c) => c.is_active).length,
    inactive: customers.filter((c) => !c.is_active).length,
    byCountry: {
      EU:  customers.filter((c) => c.country === 'EU').length,
      USA: customers.filter((c) => c.country === 'USA').length,
      SA:  customers.filter((c) => c.country === 'SA').length,
    },
  }), [customers]);

  const handleSubmit = async (data: Partial<Customer>) => {
    if (editing) {
      await updateCustomer.mutateAsync({ id: editing.id, ...data });
    } else {
      await createCustomer.mutateAsync(data);
    }
    setDialogOpen(false);
    setEditing(null);
  };

  const isSaving = createCustomer.isPending || updateCustomer.isPending;

  const renderCustomerActions = (c: Customer, sizeClass: string) => (
    <div className="flex shrink-0 justify-end gap-1">
      <Button variant="ghost" size="sm" className={sizeClass}
        onClick={() => { setEditing(c); setDialogOpen(true); }} title="Modifier" aria-label={`Modifier ${c.name}`}>
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      <Button variant="ghost" size="sm" className={`${sizeClass} text-destructive hover:text-destructive`}
        onClick={() => setDeleteTarget(c)} title="Supprimer" aria-label={`Supprimer ${c.name}`}>
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  );

  return <DataState source={{ ...customerSource, updatedAt: customerSource.dataUpdatedAt }} data={customerSource.data} what="les clients" isEmpty={false}>{(
    <div className="flex flex-col gap-4 h-full">
      {customers.length > 0 && (
        <SummaryStrip
          items={[
            { label: 'Total clients', value: stats.total },
            { label: 'Actifs', value: stats.active, tone: 'good' },
            {
              label: 'Marchés',
              value: `EU ${stats.byCountry.EU}`,
              helper: `USA ${stats.byCountry.USA} · SA ${stats.byCountry.SA}`,
            },
            { label: 'Inactifs', value: stats.inactive, tone: stats.inactive > 0 ? 'watch' : 'default' },
          ]}
        />
      )}

      {/* Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input className="ps-8 h-10" placeholder="Rechercher un client..."
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        <Select value={filterCountry} onValueChange={setFilterCountry}>
          <SelectTrigger aria-label="Pays du client" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous pays</SelectItem>
            <SelectItem value="EU">🇪🇺 EU</SelectItem>
            <SelectItem value="USA">🇺🇸 USA</SelectItem>
            <SelectItem value="SA">🇸🇦 SA</SelectItem>
          </SelectContent>
        </Select>

        <Select value={filterActive} onValueChange={(v) => setFilterActive(v as typeof filterActive)}>
          <SelectTrigger aria-label="Statut du client" className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous</SelectItem>
            <SelectItem value="active">Actifs</SelectItem>
            <SelectItem value="inactive">Inactifs</SelectItem>
          </SelectContent>
        </Select>

        <Button size="sm" className="min-h-10 gap-1" onClick={() => { setEditing(null); setDialogOpen(true); }}>
          <Plus className="h-3.5 w-3.5" /> Nouveau client
        </Button>
      </div>

      {/* Mobile cards (< md) */}
      <div className="space-y-2.5 md:hidden">
        {isLoading && (
          <div className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">Chargement...</div>
        )}
        {!isLoading && filtered.length === 0 && (
          <div className="rounded-xl border bg-card py-10 text-center text-sm text-muted-foreground">
            {customers.length === 0
              ? 'Aucun client. Créez votre premier client.'
              : 'Aucun résultat pour cette recherche.'}
          </div>
        )}
        {filtered.map((c) => (
          <div key={c.id} className="rounded-xl border bg-card p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs text-muted-foreground">{c.code}</span>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-xs font-medium ${COUNTRY_BADGE[c.country] ?? ''}`}>
                    {COUNTRY_LABEL[c.country] ?? c.country}
                  </span>
                  <Badge variant={c.is_active ? 'default' : 'secondary'}
                    className={c.is_active ? 'bg-emerald-100 text-emerald-700 border-emerald-200 hover:bg-emerald-100' : ''}>
                    {c.is_active ? 'Actif' : 'Inactif'}
                  </Badge>
                </div>
                <p className="mt-1 font-medium text-sm truncate">{c.name}</p>
              </div>
              {renderCustomerActions(c, 'h-10 w-10 p-0')}
            </div>
            {(c.contact_name || c.contact_email || c.contact_phone) && (
              <div className="space-y-0.5 text-xs border-t pt-2">
                {c.contact_name && <p className="font-medium text-foreground">{c.contact_name}</p>}
                {c.contact_email && (
                  <a href={`mailto:${c.contact_email}`} className="flex items-center gap-1 text-blue-600 hover:underline break-all">
                    <Mail className="h-3 w-3 shrink-0" />{c.contact_email}
                  </a>
                )}
                {c.contact_phone && (
                  <p className="flex items-center gap-1 text-muted-foreground">
                    <Phone className="h-3 w-3 shrink-0" />{c.contact_phone}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground border-t pt-2">
              <span>{LANG_LABEL[c.preferred_language] ?? c.preferred_language} · {c.preferred_currency}</span>
              {c.preferred_incoterms && <span>· {c.preferred_incoterms}</span>}
              {c.port_of_destination && <span>· {c.port_of_destination}</span>}
            </div>
          </div>
        ))}
      </div>

      {/* Desktop Table (>= md) */}
      <div className="hidden md:block flex-1 overflow-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30 sticky top-0">
            <tr>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Code</th>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Raison sociale</th>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Pays</th>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Contact</th>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Préférences</th>
              <th className="text-start px-4 py-2.5 font-medium text-xs text-muted-foreground">Statut</th>
              <th className="text-end px-4 py-2.5 font-medium text-xs text-muted-foreground">Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={7} className="text-center py-12 text-muted-foreground">Chargement...</td></tr>
            )}
            {!isLoading && filtered.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center py-12 text-muted-foreground">
                  {customers.length === 0
                    ? 'Aucun client. Créez votre premier client.'
                    : 'Aucun résultat pour cette recherche.'}
                </td>
              </tr>
            )}
            {filtered.map((c) => (
              <tr key={c.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{c.code}</td>
                <td className="px-4 py-2.5 font-medium">{c.name}</td>
                <td className="px-4 py-2.5">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-xs font-medium ${COUNTRY_BADGE[c.country] ?? ''}`}>
                    {COUNTRY_LABEL[c.country] ?? c.country}
                  </span>
                  {c.specific_country && (
                    <span className="ms-1 text-xs text-muted-foreground">{c.specific_country}</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-col gap-0.5">
                    {c.contact_name && <span className="text-xs">{c.contact_name}</span>}
                    {c.contact_email && (
                      <a href={`mailto:${c.contact_email}`}
                        className="flex items-center gap-1 text-xs text-blue-600 hover:underline">
                        <Mail className="h-3 w-3" />{c.contact_email}
                      </a>
                    )}
                    {c.contact_phone && (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Phone className="h-3 w-3" />{c.contact_phone}
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                    <span>{LANG_LABEL[c.preferred_language] ?? c.preferred_language} · {c.preferred_currency}</span>
                    {c.preferred_incoterms && <span>{c.preferred_incoterms}</span>}
                    {c.port_of_destination && <span>{c.port_of_destination}</span>}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant={c.is_active ? 'default' : 'secondary'}
                    className={c.is_active ? 'bg-emerald-100 text-emerald-700 border-emerald-200 hover:bg-emerald-100' : ''}>
                    {c.is_active ? 'Actif' : 'Inactif'}
                  </Badge>
                </td>
                <td className="px-4 py-2.5">
                  {renderCustomerActions(c, 'h-9 w-9 p-0')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CustomerDialog
        open={dialogOpen}
        onOpenChange={(v) => { setDialogOpen(v); if (!v) setEditing(null); }}
        initial={editing}
        onSubmit={handleSubmit}
        isSaving={isSaving}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer ce client ?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.name} sera supprimé définitivement. Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleteTarget) return;
                await deleteCustomer.mutateAsync(deleteTarget.id);
                setDeleteTarget(null);
              }}>
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )}</DataState>;
}
