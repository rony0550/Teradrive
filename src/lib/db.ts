// Firestore-compatible data access layer backed by Supabase.
// Keeps the same call signatures (doc/collection/query/where/limit/onSnapshot/
// getDoc/setDoc/updateDoc/deleteDoc/serverTimestamp/deleteField/Timestamp) so the
// existing feature components require only an import path change.
import { supabase, getAuthToken } from './supabase';
import { isTimestamp, toTimestamp, Timestamp, type Timestamp as TimestampType } from './timestamp';

export { getAuthToken, Timestamp };
export type { TimestampType };
export const db = supabase;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

// Primary key column per logical collection.
const TABLE_PK: Record<string, string> = {
  userProfiles: 'uid',
  files: 'id',
  folders: 'id',
  shareLinks: 'shareCode',
  folderShares: 'shareCode',
  collaborators: 'id',
  upgradeRequests: 'id',
  appSettings: 'id',
  publicConfig: 'id',
};

function pkFor(table: string): string {
  return TABLE_PK[table] || 'id';
}

export interface DocRef {
  __type: 'doc';
  table: string;
  id: string;
}
export interface CollectionRef {
  __type: 'collection';
  table: string;
}
export interface QueryRef {
  __type: 'query';
  table: string;
  filters: Filter[];
  limitN?: number;
}
interface Filter {
  field: string;
  op: '==';
  value: unknown;
}
interface LimitClause {
  __limit: number;
}
type Clause = Filter | LimitClause;

export function doc(_db: unknown, table: string, id = ''): DocRef {
  return { __type: 'doc', table, id };
}

export function collection(_db: unknown, table: string): CollectionRef {
  return { __type: 'collection', table };
}

export function where(field: string, op: '==', value: unknown): Filter {
  return { field, op, value };
}

export function limit(n: number): LimitClause {
  return { __limit: n };
}

export function query(base: CollectionRef, ...clauses: Clause[]): QueryRef {
  const filters: Filter[] = [];
  let limitN: number | undefined;
  for (const clause of clauses) {
    if ('__limit' in clause) limitN = clause.__limit;
    else filters.push(clause);
  }
  return { __type: 'query', table: base.table, filters, limitN };
}

export function serverTimestamp(): TimestampType {
  return toTimestamp(new Date());
}

export function deleteField(): { __deleteField: true } {
  return { __deleteField: true };
}

function isDeleteField(value: unknown): value is { __deleteField: true } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __deleteField?: boolean }).__deleteField === true
  );
}

// Convert Supabase columns named *At (timestamptz ISO strings) into Timestamp objects.
function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'string' && value && key.endsWith('At')) {
      const parsed = new Date(value);
      out[key] = Number.isNaN(parsed.getTime()) ? value : toTimestamp(parsed);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function serialize(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data || {})) {
    if (value === undefined) continue;
    if (isDeleteField(value)) {
      out[key] = null;
      continue;
    }
    if (isTimestamp(value)) {
      out[key] = value.toDate().toISOString();
      continue;
    }
    out[key] = value;
  }
  return out;
}

export interface DocSnapshot {
  id: string;
  exists(): boolean;
  data(): Record<string, any> | undefined;
  get(field: string): unknown;
}

export interface QuerySnapshot {
  docs: DocSnapshot[];
  empty: boolean;
  size: number;
}

function makeDocSnapshot(table: string, row: Record<string, unknown> | null): DocSnapshot {
  const pk = pkFor(table);
  return {
    id: row ? String(row[pk] ?? '') : '',
    exists: () => row !== null,
    data: () => (row === null ? undefined : row),
    get: (field: string) => (row ? row[field] : undefined),
  };
}

async function fetchDoc(ref: DocRef): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from(ref.table)
    .select('*')
    .eq(pkFor(ref.table), ref.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? normalizeRow(data as Record<string, unknown>) : null;
}

async function selectRows(ref: QueryRef | CollectionRef): Promise<Record<string, unknown>[]> {
  let builder = supabase.from(ref.table).select('*');
  if (ref.__type === 'query') {
    for (const filter of ref.filters) {
      builder = builder.eq(filter.field, filter.value as never);
    }
    if (ref.limitN) builder = builder.limit(ref.limitN);
  }
  const { data, error } = await builder;
  if (error) throw new Error(error.message);
  return (data || []).map((row) => normalizeRow(row as Record<string, unknown>));
}

export async function getDoc(ref: DocRef): Promise<DocSnapshot> {
  return makeDocSnapshot(ref.table, await fetchDoc(ref));
}

export const getDocFromServer = getDoc;

export async function setDoc(
  ref: DocRef,
  data: Record<string, unknown>,
  _options?: unknown
): Promise<void> {
  const row = serialize(data);
  row[pkFor(ref.table)] = ref.id;
  const { error } = await supabase.from(ref.table).upsert(row);
  if (error) throw new Error(error.message);
}

export async function updateDoc(ref: DocRef, data: Record<string, unknown>): Promise<void> {
  const patch = serialize(data);
  if (Object.keys(patch).length === 0) return;
  const { error } = await supabase.from(ref.table).update(patch).eq(pkFor(ref.table), ref.id);
  if (error) throw new Error(error.message);
}

export async function deleteDoc(ref: DocRef): Promise<void> {
  const { error } = await supabase.from(ref.table).delete().eq(pkFor(ref.table), ref.id);
  if (error) throw new Error(error.message);
}

type SnapshotTarget = DocRef | QueryRef | CollectionRef;

export function onSnapshot(
  target: DocRef,
  onNext: (snap: DocSnapshot) => void,
  onError?: (err: Error) => void
): () => void;
export function onSnapshot(
  target: QueryRef | CollectionRef,
  onNext: (snap: QuerySnapshot) => void,
  onError?: (err: Error) => void
): () => void;
export function onSnapshot(
  target: SnapshotTarget,
  onNext: (snap: any) => void,
  onError?: (err: Error) => void
): () => void {
  let cancelled = false;
  const table = target.table;

  const refresh = async () => {
    if (cancelled) return;
    try {
      if (target.__type === 'doc') {
        const row = await fetchDoc(target);
        if (!cancelled) onNext(makeDocSnapshot(table, row));
      } else {
        const rows = await selectRows(target);
        if (!cancelled) {
          const docs = rows.map((row) => makeDocSnapshot(table, row));
          onNext({ docs, empty: docs.length === 0, size: docs.length });
        }
      }
    } catch (err) {
      if (!cancelled && onError) onError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  void refresh();

  const realtimeFilter =
    target.__type === 'doc'
      ? `${pkFor(table)}=eq.${target.id}`
      : target.__type === 'query' && target.filters.length === 1
        ? `${target.filters[0].field}=eq.${String(target.filters[0].value)}`
        : undefined;

  const channel = supabase
    .channel(`rt-${table}-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes' as never,
      {
        event: '*',
        schema: 'public',
        table,
        ...(realtimeFilter ? { filter: realtimeFilter } : {}),
      } as never,
      () => {
        void refresh();
      }
    )
    .subscribe();

  return () => {
    cancelled = true;
    void supabase.removeChannel(channel);
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Supabase Data Error:', JSON.stringify({ error: message, operationType, path }));
  throw error instanceof Error ? error : new Error(message);
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await supabase.from('userProfiles').select('uid').limit(1);
  } catch {
    /* connectivity probe is best-effort */
  }
}
