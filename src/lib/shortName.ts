/** Alias (short name) when set, else the full name — for compact places like timetable cells. */
export const shortName = (item?: { name?: string; alias?: string } | null, fallback = '') =>
  item?.alias?.trim() || item?.name || fallback;

/** "Database Management Systems (DBMS)" — full name with the alias, for lists. */
export const nameWithAlias = (item?: { name?: string; alias?: string } | null) =>
  item?.alias?.trim() && item.alias.trim().toLowerCase() !== (item.name || '').trim().toLowerCase()
    ? `${item.name} (${item.alias.trim()})` : (item?.name || '');
