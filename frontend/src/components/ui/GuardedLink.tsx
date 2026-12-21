import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * A drill-down link that only navigates when the viewer may open the destination.
 * Without permission it renders the same content statically (when `staticClassName`
 * is given) or nothing, so a card never lands the user on an access-denied page.
 */
export function GuardedLink({
  to,
  allowed,
  className,
  staticClassName,
  children,
}: {
  to: string;
  allowed: boolean;
  className: string;
  staticClassName?: string;
  children: ReactNode;
}) {
  if (allowed) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    );
  }
  if (staticClassName === undefined) return null;
  return <div className={staticClassName}>{children}</div>;
}
