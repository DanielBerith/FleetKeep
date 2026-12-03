import { SystemActor, type Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const planner = "user1";
const mechanic = "user2";

interface SampleVehicle {
  code: string;
  description: string;
  odometer: number;
  /** Kilometres a day. */
  daily: number;
  licence: number;
  roadworthy: number;
}

/** Replays ten months of driving and servicing, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).vehicles.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const day = (offset: number): DateOnly => addDays(today, offset);
  const past = new ManualClock(atTime(day(-300), 6));
  const { plans, vehicles, records, fleet } = servicesAt(past);

  const plan = async (code: string, name: string, interval: object) => (await plans.create(planner, { code, name, ...interval })).id;
  const minor = await plan("MINOR", "Minor service", { intervalKm: 15_000, intervalMonths: 12 });
  const major = await plan("MAJOR", "Major service", { intervalKm: 60_000, intervalMonths: 36, warnKm: 2_500 });
  const brakes = await plan("BRAKES", "Brake inspection", { intervalMonths: 6, isCritical: true });
  const old = await plan("WINTER", "Winter check", { intervalMonths: 12 });
  await plans.setActive(planner, old, false);

  const fleetList: SampleVehicle[] = [
    { code: "VAN-01", description: "Delivery van", odometer: 42_000, daily: 60, licence: 200, roadworthy: 120 },
    { code: "VAN-02", description: "Delivery van", odometer: 88_000, daily: 65, licence: 21, roadworthy: -230 },
    { code: "TRUCK-01", description: "Box truck", odometer: 151_000, daily: 120, licence: 90, roadworthy: 75 },
    { code: "TRUCK-02", description: "Flatbed truck", odometer: 203_000, daily: 90, licence: 160, roadworthy: -4 },
    { code: "CAR-01", description: "Pool car", odometer: 12_500, daily: 25, licence: 250, roadworthy: 400 },
    { code: "BUS-01", description: "Staff minibus", odometer: 74_000, daily: 80, licence: 110, roadworthy: 95 },
    { code: "CAR-02", description: "Pool car", odometer: 61_000, daily: 30, licence: -90, roadworthy: -30 },
  ];
  const ids = new Map<string, number>();
  for (const { code, description, odometer, licence, roadworthy } of fleetList) {
    const request = { code, description, odometer, licenceExpiry: day(licence), roadworthyExpiry: day(roadworthy) };
    const { id } = await vehicles.register(planner, request);
    ids.set(code, id);
    await vehicles.followPlan(planner, id, { planId: minor, lastServiceOdometer: Math.max(0, odometer - 4_000), lastServiceOn: day(-340) });
    await vehicles.followPlan(planner, id, { planId: major });
    if (code.startsWith("TRUCK")) {
      await vehicles.followPlan(planner, id, { planId: brakes });
    }
  }
  const idOf = (code: string) => ids.get(code) ?? 0;
  const odometerOf = (code: string, offset: number) => {
    const vehicle = fleetList.find((v) => v.code === code);
    return (vehicle?.odometer ?? 0) + (vehicle?.daily ?? 0) * (offset + 300);
  };
  const service = (code: string, offset: number, description: string, labour: number, parts: number, planIds: number[]) =>
    records.record(mechanic, idOf(code), {
      date: day(offset),
      odometer: odometerOf(code, offset),
      description,
      workshop: "Workshop A",
      labour,
      parts,
      planIds,
    });

  const work: Record<number, () => Promise<unknown>> = {
    [-270]: async () => {
      const { id } = await service("VAN-01", -270, "Minor service", 950, 1_100, [minor]);
      await records.void(planner, id, { reason: "Entered for the wrong vehicle" });
    },
    [-240]: () => vehicles.renew(planner, idOf("VAN-02"), { document: "Roadworthy", expiresOn: day(140), reference: "RW-2", fee: 450 }),
    [-210]: () => service("VAN-02", -210, "Minor service", 950, 1_240, [minor]),
    [-180]: () => service("TRUCK-01", -180, "Minor service with brake inspection", 2_100, 3_450.5, [minor, brakes]),
    [-150]: () => service("TRUCK-02", -150, "Brake inspection, new pads", 1_300, 2_875, [brakes]),
    [-120]: () => service("VAN-01", -120, "Minor service", 950, 1_180, [minor]),
    [-90]: () => service("TRUCK-01", -90, "Minor service", 2_100, 2_900, [minor]),
    [-60]: () => service("VAN-02", -60, "Replaced a door mirror", 250, 780, []),
    [-30]: () => service("CAR-01", -30, "Minor service", 800, 950, [minor]),
  };
  for (let offset = -270; offset < 0; offset += 30) {
    past.set(atTime(day(offset), 16));
    await work[offset]?.();
    for (const { code } of fleetList) {
      await vehicles.addReading(planner, idOf(code), { odometer: odometerOf(code, offset) });
    }
    await fleet.updateStatuses(SystemActor);
  }
  await vehicles.setActive(planner, idOf("CAR-02"), false);
  await servicesAt(clock).fleet.updateStatuses(SystemActor);
  return true;
}
