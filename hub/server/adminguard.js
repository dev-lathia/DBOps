// Pure rule (no DB) so it can be unit-tested: an update must never leave the system without an ACTIVE Admin.
const isAdmin = (roles) => (roles || []).some((r) => String(r).toLowerCase() === 'admin');
export function wouldRemoveLastAdmin({ currentStatus, currentRoles, activeAdmins, nextStatus, nextRoles }) {
  const isActiveAdminNow = currentStatus === 'ACTIVE' && isAdmin(currentRoles);
  const staysActiveAdmin = nextStatus === 'ACTIVE' && isAdmin(nextRoles);
  return isActiveAdminNow && !staysActiveAdmin && Number(activeAdmins) <= 1;
}
