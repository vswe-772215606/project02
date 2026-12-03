/**
 * Starting with Windows.
 *
 * The till is the server: after a power cut or a restart nothing worked until
 * someone remembered to open the app. Only the real till registers itself —
 * a trial installed beside it must not start a second server at every login —
 * and only once per install, so an operator who switches it off in Windows
 * (Task Manager, "Startup") is not overruled at the next start.
 */
export const AUTOSTART_MARKER = 'autostart-registered';

export function shouldRegisterAutostart(input: {
  packaged: boolean;
  platform: string;
  variant: string;
  alreadyRegistered: boolean;
}): boolean {
  return input.packaged && input.platform === 'win32' && input.variant === 'production' && !input.alreadyRegistered;
}
