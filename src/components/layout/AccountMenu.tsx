import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, KeyRound, LogOut, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ChangePasswordForm } from '@/components/auth/ChangePasswordForm';
import { AuditLogPanel } from '@/components/audit';
import { useAuthContext } from '@/contexts/AuthContext';
import { ROLE_CONFIG } from '@/types/roles';

const initials = (name: string) =>
  name.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';

/** Who is signed in, and the personal actions that used to sit in the sidebar footer. */
export function AccountMenu({ onRefresh }: { onRefresh: () => void | Promise<void> }) {
  const { t } = useTranslation();
  const { user, profile, roles, signOut, isAdmin } = useAuthContext();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const name = profile?.full_name || user?.email || '';
  const roleLabel = roles.map((role) => ROLE_CONFIG[role]?.label).filter(Boolean).join(' · ');

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-11 gap-2 rounded-full px-1.5 sm:pe-3" aria-label={`${t('account.menu')} : ${name}`}>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">{initials(name)}</span>
            <span className="hidden max-w-[10rem] truncate text-sm font-semibold xl:inline">{name}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="space-y-0.5">
            <p className="truncate text-sm font-semibold">{name}</p>
            {roleLabel && <p className="truncate text-xs font-normal text-muted-foreground">{roleLabel}</p>}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => void onRefresh()}>
            <RefreshCw className="h-4 w-4" />{t('account.refresh')}
          </DropdownMenuItem>
          {isAdmin && (
            <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => setAuditOpen(true)}>
              <History className="h-4 w-4" />{t('account.auditLog')}
            </DropdownMenuItem>
          )}
          {user && (
            <DropdownMenuItem className="min-h-11 gap-2" onSelect={() => setPasswordOpen(true)}>
              <KeyRound className="h-4 w-4" />{t('account.changePassword')}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-11 gap-2 text-destructive focus:text-destructive" onSelect={() => void signOut()}>
            <LogOut className="h-4 w-4" />{t('account.signOut')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('account.changePassword')}</DialogTitle>
            <DialogDescription>{t('account.otherDevices')}</DialogDescription>
          </DialogHeader>
          <ChangePasswordForm onDone={() => setPasswordOpen(false)} />
        </DialogContent>
      </Dialog>

      {isAdmin && (
        <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
          <DialogContent className="max-h-[85vh] max-w-4xl overflow-hidden">
            <DialogHeader>
              <DialogTitle>{t('account.auditLog')}</DialogTitle>
            </DialogHeader>
            <div className="max-h-[calc(85vh-120px)] overflow-auto">
              <AuditLogPanel />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
