/** Server policy, deliberately opt-in; no ERP permissions are granted here. */
export function draftWritesEnabled(user?: string, env: Record<string, string | undefined> = process.env) {
  if (env.NOTA_ENABLE_DRAFT_CREATION !== 'true') return false;
  const allowed = (env.NOTA_DRAFT_CREATION_ALLOWED_USERS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  return !allowed.length || !!user && allowed.includes(user.toLowerCase());
}
