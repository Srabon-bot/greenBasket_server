import { type Document } from 'mongodb';

import { getDb } from '../config/db.js';
import { getStoreById } from '../module/store/model.js';

/**
 * Delivery slots (Asia/Dhaka windows) with per-store capacity.
 *
 * Capacity lives in `slot_bookings` counters keyed `${storeId}:${slotStartISO}`.
 * Reservation is a conditional atomic increment (count < capacity), the same
 * race-safe pattern as stock reservation; cancellation decrements once
 * (guarded by `slotReleased` on the order). Counters only move through
 * reserve/release — seeded catalogue orders predate slots and hold none.
 */
export const SLOT_WINDOWS: { startHour: number; endHour: number }[] = [
  { startHour: 8, endHour: 11 },
  { startHour: 11, endHour: 14 },
  { startHour: 14, endHour: 17 },
  { startHour: 17, endHour: 20 },
  { startHour: 20, endHour: 22 },
];

export const DEFAULT_SLOT_CAPACITY = 20;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const CUTOFF_MS = 90 * 60 * 1000;

export type SlotOption = {
  start: Date;
  end: Date;
  date: string; // Dhaka YYYY-MM-DD
  startHour: number;
  endHour: number;
  dayOffset: number; // 0 = today (Dhaka), 1 = tomorrow
};

function dhakaDateString(base: Date, dayOffset: number): string {
  const shifted = new Date(base.getTime() + DHAKA_OFFSET_MS + dayOffset * 86_400_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function slotInstant(date: string, hourDhaka: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hourDhaka) - DHAKA_OFFSET_MS);
}

/** Bookable windows from now: today's remaining slots, or tomorrow's when
 * fewer than two remain today. A slot must start at least 90 minutes out. */
export function buildSlotOptions(now = new Date()): SlotOption[] {
  const earliest = now.getTime() + CUTOFF_MS;
  const options: SlotOption[] = [];
  const todayCount = (): number => options.filter((o) => o.dayOffset === 0).length;

  for (let dayOffset = 0; dayOffset <= 1; dayOffset += 1) {
    if (dayOffset === 1 && todayCount() >= 2) break;
    const date = dhakaDateString(now, dayOffset);
    for (const win of SLOT_WINDOWS) {
      const start = slotInstant(date, win.startHour);
      if (start.getTime() < earliest) continue;
      options.push({
        start,
        end: slotInstant(date, win.endHour),
        date,
        startHour: win.startHour,
        endHour: win.endHour,
        dayOffset,
      });
    }
  }
  return options;
}

export function findSlotOption(startISO: string, now = new Date()): SlotOption | null {
  const target = new Date(startISO).getTime();
  return buildSlotOptions(now).find((o) => o.start.getTime() === target) ?? null;
}

export async function slotCapacityForStore(storeId: string): Promise<number> {
  const store = await getStoreById(storeId);
  const raw = store?.slotCapacity;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(500, Math.max(1, Math.trunc(raw)));
  }
  return DEFAULT_SLOT_CAPACITY;
}

function counterCollection() {
  return getDb().collection('slot_bookings');
}

let counterIndexes: Promise<unknown> | null = null;
function ensureCounterIndex(): Promise<unknown> {
  if (!counterIndexes) {
    counterIndexes = counterCollection().createIndex({ key: 1 }, { unique: true }).catch(() => null);
  }
  return counterIndexes;
}

function counterKey(storeId: string, start: Date): string {
  return `${storeId}:${start.toISOString()}`;
}

/** Atomically take one unit of capacity. Returns false when the slot is full. */
export async function reserveSlot(storeId: string, start: Date): Promise<boolean> {
  await ensureCounterIndex();
  const capacity = await slotCapacityForStore(storeId);
  const key = counterKey(storeId, start);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const updated = await counterCollection().findOneAndUpdate(
      { key, count: { $lt: capacity } },
      { $inc: { count: 1 }, $set: { updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (updated) return true;
    const existing = await counterCollection().findOne({ key });
    if (!existing) {
      try {
        await counterCollection().insertOne({
          key,
          storeId,
          slotStart: start,
          count: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as Document);
        return true;
      } catch (error) {
        if ((error as { code?: number })?.code === 11000) continue;
        throw error;
      }
    }
    return false; // exists and is at/over capacity
  }
  return false;
}

/** Give one unit back (floored at zero). */
export async function releaseSlot(storeId: string, start: Date): Promise<void> {
  const key = counterKey(storeId, start);
  await counterCollection().findOneAndUpdate(
    { key, count: { $gt: 0 } },
    { $inc: { count: -1 }, $set: { updatedAt: new Date() } },
  );
}

export type StoreSlotAvailability = {
  storeId: string;
  capacity: number;
  slots: (SlotOption & { remaining: number; full: boolean })[];
};

export async function slotAvailability(storeIds: string[]): Promise<StoreSlotAvailability[]> {
  const options = buildSlotOptions();
  const starts = options.map((o) => o.start);
  const counters = await counterCollection()
    .find({ storeId: { $in: storeIds }, slotStart: { $in: starts } })
    .toArray();
  const byKey = new Map<string, number>();
  for (const counter of counters) {
    byKey.set(`${counter.storeId}:${new Date(counter.slotStart as Date).toISOString()}`, (counter.count as number) ?? 0);
  }

  const result: StoreSlotAvailability[] = [];
  for (const storeId of storeIds) {
    const capacity = await slotCapacityForStore(storeId);
    result.push({
      storeId,
      capacity,
      slots: options.map((option) => {
        const booked = byKey.get(counterKey(storeId, option.start)) ?? 0;
        const remaining = Math.max(capacity - booked, 0);
        return { ...option, remaining, full: remaining === 0 };
      }),
    });
  }
  return result;
}

/** Earliest slot every listed store can still take (default when the client
 * sends none). */
export async function earliestCommonSlot(storeIds: string[]): Promise<SlotOption | null> {
  const availability = await slotAvailability(storeIds);
  const options = buildSlotOptions();
  for (const option of options) {
    const startISO = option.start.toISOString();
    const ok = availability.every((entry) =>
      entry.slots.some((s) => s.start.toISOString() === startISO && !s.full),
    );
    if (ok) return option;
  }
  return null;
}
