import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useReturnFocus } from "./shared";

export function DiscardDialog({
  open,
  title,
  action,
  keep,
  discard,
}: {
  open: boolean;
  title: string;
  action: string;
  keep: () => void;
  discard: () => void;
}) {
  const focus = useReturnFocus();
  return (
    <AlertDialog open={open}>
      <AlertDialogContent {...focus} className="admin-app admin-dialog" onEscapeKeyDown={keep}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>
          Your latest changes have not been saved and cannot be recovered.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={keep}>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={discard}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
