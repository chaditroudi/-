# Navigation parity map — sidebar removed

Date: 7 Nov 2026. Replaces the left sidebar (`src/components/layout/AppSidebar.tsx`, deleted) with workspace hubs, a top bar and the dock.
Single source: `src/lib/navigation.ts`. Proof: `src/lib/navigation.test.ts` checks, for all 28 roles, that every tab the role may open is reachable and that nothing the server refuses is offered (57 tests).

## How each person moves now

| Who | Desktop and tablet landscape (≥ 1024 px) | Tablet portrait and phone (< 1024 px) |
|---|---|---|
| Floor workers (operators, inspector, storekeeper, technician, reception chiefs, auditor) | Top bar (factory, station, search, language, notifications, account) + dock: Accueil, their station (QC for inspectors), Scan, Alertes, Plus | Same |
| Supervisors | Top bar with hubs (Aujourd'hui, Filière, Bureau, Direction if served, Paramètres if served) + a row of the current hub's screens | Top bar + screens row + dock: Accueil, Filière, Bureau, Alertes, Plus |
| Direction and administrators | Same as supervisors; the home also lists every hub as tiles (command centre) | Same as supervisors |

"Plus" opens a sheet with every screen the role may open, and for floor workers their account actions. Ctrl K search is unchanged.

## Where every former sidebar entry went

| Former sidebar entry | Group | Deep link (unchanged) | Now reached from |
|---|---|---|---|
| Accueil | Aujourd'hui | `?tab=home` | Hub "Aujourd'hui", dock Accueil |
| Scanner | Aujourd'hui | `?tab=scan` | Hub "Aujourd'hui" screens row, dock Scan, Plus |
| Alertes | Aujourd'hui | `?tab=alerts` | Hub "Aujourd'hui" screens row, dock Alertes, notifications |
| En direct | Aujourd'hui | `?tab=live` | Hub "Aujourd'hui" screens row, Plus |
| Réception | Filière | `?tab=receptions` | Hub Filière (tile + screens row), worker dock |
| Contrôle qualité | Filière | `?tab=receptions&view=qc` | Hub Filière, inspector dock |
| Stock | Filière | `?tab=storage` (+ legacy `stock-*`) | Hub Filière, storekeeper dock |
| Production | Filière | `?tab=production` (+ `view=`) | Hub Filière, operator dock |
| Conditionnement | Filière | `?tab=packaging` | Hub Filière, packaging dock |
| Expédition | Filière | `?tab=logistics` (+ `view=bde`) | Hub Filière |
| Qualité | Bureau | `?tab=quality` | Hub Bureau |
| Fournisseurs | Bureau | `?tab=suppliers` | Hub Bureau |
| Achats | Bureau | `?tab=purchasing` | Hub Bureau |
| Articles | Bureau | `?tab=materials` | Hub Bureau |
| Clients | Bureau | `?tab=customers` | Hub Bureau |
| Export | Bureau | `?tab=export` | Hub Bureau |
| Maintenance | Bureau | `?tab=maintenance` | Hub Bureau, technician dock |
| Ressources humaines | Bureau | `?tab=hr` | Hub Bureau |
| Indicateurs | Direction | `?tab=analytics` | Hub Direction |
| Cockpit usine | Direction | `?tab=sage-operations` | Hub Direction |
| Paramètres | (admin) | `?tab=settings` | Hub Paramètres (opens Settings directly) |
| Name, role (footer) | footer | — | Account menu (top bar) |
| Changer mon mot de passe (footer) | footer | — | Account menu; floor workers also in Plus |
| Se déconnecter (footer) | footer | — | Account menu; floor workers also in Plus |
| Journal d'audit (header, admin) | header | — | Account menu (admin only) |
| Actualiser (header) | header | — | Account menu |

New deep links: `?tab=home&view=hub-filiere`, `hub-bureau`, `hub-direction` open a hub page (reload and back keep working). No new route; `?tab=` handling is unchanged.

## Not changed
Server permissions (`apiAccess` / `serverAccess.generated.json`), routes in `App.tsx`, every screen's content, the supplier portal (`/portail`), the lot passport and the login.
