/**
 * Cache tag ids. Requests that name a server (`profileId`) get their own tags, so
 * changing one server never refetches what the screens show for the active one.
 */
export function blockingTag(profileId?: string) {
  return { type: 'Blocking' as const, id: profileId ?? 'ACTIVE' };
}

export function domainTag(id: string, profileId?: string) {
  return { type: 'Domain' as const, id: profileId === undefined ? id : `${profileId}/${id}` };
}

export function domainListTag(profileId?: string) {
  return domainTag('LIST', profileId);
}
