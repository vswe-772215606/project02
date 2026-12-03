/**
 * What an edit of a staff record may not do.
 *
 * `PATCH /api/users/:id` is open to ADMIN and OWNER and took `role` and
 * `isActive` from the body unchecked: an admin could make themselves owner, and
 * an owner could switch off or demote the last owner, which the separate
 * deactivate route refuses. Roles are plain strings here so the renderer could
 * ask the same question.
 */
export type StaffRole = 'OWNER' | 'ADMIN' | 'WAITER';

export type UserUpdateRefusal =
  /** Only an owner edits an owner's record. */
  | 'OWNER_RECORD'
  /** Only an owner changes anyone's role. */
  | 'ROLE_CHANGE'
  /** The last active owner stays an active owner. */
  | 'LAST_OWNER'
  /** An admin or owner signs in with a username and password. */
  | 'NEEDS_LOGIN'
  /** A waiter signs in with a PIN. */
  | 'NEEDS_PIN';

export type UserUpdateFacts = {
  actorRole: StaffRole;
  existing: { role: StaffRole; isActive: boolean; hasUsername: boolean; hasPassword: boolean; hasPin: boolean };
  change: { role?: StaffRole; isActive?: boolean; username?: string | null; password?: string; pin?: string };
  /** Active owners before the edit, the edited record included when it is one. */
  activeOwners: number;
};

export function roleChanges(facts: Pick<UserUpdateFacts, 'existing' | 'change'>): boolean {
  return facts.change.role !== undefined && facts.change.role !== facts.existing.role;
}

/** Whether the edit switches an active record off. */
export function deactivates(facts: Pick<UserUpdateFacts, 'existing' | 'change'>): boolean {
  return facts.existing.isActive && facts.change.isActive === false;
}

/** The first rule the edit breaks, or null when it may be saved. */
export function userUpdateRefusal(facts: UserUpdateFacts): UserUpdateRefusal | null {
  const { actorRole, existing, change, activeOwners } = facts;
  const changesRole = roleChanges(facts);

  if (existing.role === 'OWNER' && actorRole !== 'OWNER') return 'OWNER_RECORD';
  if (changesRole && actorRole !== 'OWNER') return 'ROLE_CHANGE';

  const leavesOwners = existing.role === 'OWNER' && existing.isActive && (changesRole || deactivates(facts));
  if (leavesOwners && activeOwners <= 1) return 'LAST_OWNER';

  if (changesRole) {
    if (change.role === 'WAITER') {
      if (!existing.hasPin && !change.pin) return 'NEEDS_PIN';
    } else {
      const hasUsername = change.username === undefined ? existing.hasUsername : Boolean(change.username);
      if (!hasUsername || (!existing.hasPassword && !change.password)) return 'NEEDS_LOGIN';
    }
  }
  return null;
}
