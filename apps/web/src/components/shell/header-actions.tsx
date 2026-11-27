/**
 * Kopfzeile (11.1): links der Seitentitel, rechts nur die Bedienelemente der aktuellen Seite.
 * Seiten setzen ihre Bedienelemente mit <HeaderActions>…</HeaderActions>; sie erscheinen per Portal in der Kopfzeile.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const HeaderActionsContext = createContext<HTMLElement | null>(null);

export function HeaderActions({ children }: { children: ReactNode }) {
  const target = useContext(HeaderActionsContext);
  return target ? createPortal(children, target) : null;
}
