import { Loader2, RefreshCw, Save } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';

/** Saving was refused: somebody else (another browser, the phone) saved since this page loaded. */
export function ConflictDialog() {
  const { t, conflict, dismissConflict, reload, save, saving } = useStore();
  return (
    <AlertDialog open={conflict} onOpenChange={(o) => !o && dismissConflict()}>
      <AlertDialogContent className="data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Changed elsewhere')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('The configuration was saved in another window or on another device since you opened it here. Load that state (your unsaved changes are lost) or overwrite it with yours? The overwritten state stays in the history.')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <Button variant="outline" onClick={reload} disabled={saving}>
            <RefreshCw />
            {t('Load the other state')}
          </Button>
          <Button onClick={() => save(true)} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
            {t('Overwrite')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
