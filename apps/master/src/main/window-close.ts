/**
 * What happens when someone closes the till's window.
 *
 * The window is also the server every waiter device talks to, and it used to
 * quit on one click of the X with nothing asked and nothing stopped in order.
 * Now a packaged till asks first. A quit the app started itself — an update
 * being installed, a failed start, Windows ending the session — is never
 * questioned: `appQuitting` is set from `before-quit`, which a click on the X
 * does not fire.
 */
export type CloseState = {
  packaged: boolean;
  /** `app.quit()` is already under way. */
  appQuitting: boolean;
  /** The operator has answered "Yopish". */
  confirmed: boolean;
  /** The question is on screen. */
  promptOpen: boolean;
};

/** `close`: let the window go. `ask`: hold it and put the question. `wait`: hold it, the question is already up. */
export type CloseAction = 'close' | 'ask' | 'wait';

export function closeAction(state: CloseState): CloseAction {
  if (!state.packaged || state.appQuitting || state.confirmed) return 'close';
  return state.promptOpen ? 'wait' : 'ask';
}

export const CLOSE_PROMPT = {
  title: 'Dasturni yopish',
  message: 'Chayxana Master yopilsinmi?',
  detail:
    "Dastur yopilsa, ofitsiantlar buyurtma yubora olmaydi va cheklar chiqmaydi. "
    + 'Ish kuni davomida dastur ochiq turishi kerak.',
  /** Index 0 closes. The safe answer is the default and the Esc key. */
  buttons: ['Yopish', 'Ochiq qoldirish'],
  closeIndex: 0,
  keepIndex: 1,
} as const;
