import { KeyRound } from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';

/**
 * Shown while the logged-in user is still on a first-start password. Those
 * passwords are in the program's source, so anyone can know them. It goes when
 * the password is changed in Xodimlar, or at the next login with another one.
 * Drawn like ConnectionBanner, under it.
 */
export function PasswordWarning() {
  const mustChange = useAuthStore((s) => s.mustChangePassword);
  if (!mustChange) return null;

  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-2 bg-warning px-4 py-1.5 text-sm font-medium text-warning-foreground"
    >
      <KeyRound className="h-4 w-4" />
      <span>Parol hali boshlang'ich — u hammaga ma'lum. Xodimlar bo'limida parolni o'zgartiring.</span>
    </div>
  );
}
