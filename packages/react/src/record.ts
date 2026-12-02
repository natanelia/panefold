/** Read only entries stored on the record itself, never inherited object properties. */
export function getOwnRecordValue<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
