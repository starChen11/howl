/** 聚焦隐藏或刚被禁用的控件可能直接无效，必须确认实际落点。 */
function focusIfAvailable(target: Element | null) {
  if (
    !(target instanceof HTMLElement) ||
    target === document.body ||
    !target.isConnected ||
    target.matches(':disabled') ||
    target.closest('[hidden], [inert]')
  ) {
    return false;
  }
  target.focus();
  return document.activeElement === target;
}

/** 结果卡优先回到仍开的对话框。菜单期间过了回合则回到常驻入口，避免落在新的决定上。 */
export function restoreBoardFocus(previous: Element | null, fallback: 'action' | 'menu') {
  const board = document.querySelector<HTMLElement>('.app');
  if (board?.hasAttribute('inert') || document.querySelector('[role="alertdialog"]')) return;

  const dialog = board?.querySelector<HTMLElement>('[role="dialog"]');
  const scope = dialog ?? board ?? document;
  if (scope.contains(previous) && focusIfAvailable(previous)) return;
  if (dialog) {
    dialog.focus();
    return;
  }
  if (!board) return;
  if (fallback === 'action') {
    if (focusIfAvailable(board.querySelector('#speech'))) return;
    if (focusIfAvailable(board.querySelector('.app__footer button:enabled'))) return;
  }
  focusIfAvailable(board.querySelector('.app__menu-btn'));
}
