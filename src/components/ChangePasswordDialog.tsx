import { toast } from "sonner";
import { PasswordForm } from "@/components/PasswordForm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { setOwnPassword } from "@/lib/account";

export function ChangePasswordDialog({
  open,
  onOpenChange,
  email,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email?: string | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>Choose a new password for your account.</DialogDescription>
        </DialogHeader>
        <PasswordForm
          email={email}
          submitLabel="Update password"
          onSubmit={async (password) => {
            await setOwnPassword(password);
            toast.success("Password updated.");
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
