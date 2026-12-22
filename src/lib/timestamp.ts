// Lightweight Timestamp shim replacing firebase/firestore's Timestamp.
// Values are stored in Supabase as ISO strings (timestamptz) and hydrated back
// into this shape on read so UI helpers such as formatDate()/toMillis() work.

export interface Timestamp {
  seconds: number;
  nanoseconds: number;
  toDate(): Date;
  toMillis(): number;
  valueOf(): number;
}

export function toTimestamp(date: Date): Timestamp {
  const ms = date.getTime();
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toDate: () => new Date(ms),
    toMillis: () => ms,
    valueOf: () => ms,
  };
}

export function fromDate(date: Date): Timestamp {
  return toTimestamp(date);
}

export function nowTimestamp(): Timestamp {
  return toTimestamp(new Date());
}

export function isTimestamp(value: unknown): value is Timestamp {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Timestamp).toDate === 'function' &&
    typeof (value as Timestamp).toMillis === 'function'
  );
}

// Mirrors firebase/firestore's Timestamp namespace (Timestamp.fromDate / Timestamp.now)
export const Timestamp = { fromDate, now: nowTimestamp };
