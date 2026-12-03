import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function planRoutes(app: FastifyInstance, { plans }: Services): void {
  const base = "/api/plans";
  app.get(base, async (request) => plans.list(request.query));
  app.get(`${base}/:id`, async (request) => plans.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await plans.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => plans.update(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => plans.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => plans.setActive(actorOf(request), idParam(request), false));
}

export function vehicleRoutes(app: FastifyInstance, { vehicles, records }: Services): void {
  const base = "/api/vehicles";
  const one = `${base}/:id`;
  app.get(base, async (request) => vehicles.list(request.query));
  app.get(one, async (request) => vehicles.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await vehicles.register(actorOf(request), request.body)));
  app.put(one, async (request) => vehicles.update(actorOf(request), idParam(request), request.body));
  app.post(`${one}/activate`, async (request) => vehicles.setActive(actorOf(request), idParam(request), true));
  app.post(`${one}/deactivate`, async (request) => vehicles.setActive(actorOf(request), idParam(request), false));

  app.post(`${one}/plans`, async (request, reply) =>
    reply.code(201).send(await vehicles.followPlan(actorOf(request), idParam(request), request.body)),
  );
  app.delete(`${one}/plans/:planId`, async (request) => vehicles.leavePlan(actorOf(request), idParam(request), idParam(request, "planId")));

  app.get(`${one}/readings`, async (request) => vehicles.readings(idParam(request), request.query));
  app.post(`${one}/readings`, async (request, reply) =>
    reply.code(201).send(await vehicles.addReading(actorOf(request), idParam(request), request.body)),
  );
  app.delete(`${one}/readings/:readingId`, async (request) =>
    vehicles.removeReading(actorOf(request), idParam(request), idParam(request, "readingId")),
  );

  app.get(`${one}/renewals`, async (request) => vehicles.renewals(idParam(request), request.query));
  app.post(`${one}/renewals`, async (request, reply) =>
    reply.code(201).send(await vehicles.renew(actorOf(request), idParam(request), request.body)),
  );
  app.get(`${one}/status-history`, async (request) => vehicles.statusHistory(idParam(request), request.query));

  app.post(`${one}/services`, async (request, reply) =>
    created(reply, "/api/services", await records.record(actorOf(request), idParam(request), request.body)),
  );
  app.get(`${one}/costs`, async (request) => records.vehicleCosts(idParam(request), request.query));
}

export function fleetRoutes(app: FastifyInstance, { fleet, records }: Services): void {
  app.get("/api/services", async (request) => records.list(request.query));
  app.get("/api/services/:id", async (request) => records.get(idParam(request)));
  app.post("/api/services/:id/void", async (request) => records.void(actorOf(request), idParam(request), request.body));
  app.get("/api/summary", async () => fleet.summary());
  app.get("/api/availability", async (request) => fleet.availability(request.query));
  app.get("/api/costs", async (request) => records.fleetCosts(request.query));
  app.get("/api/due", async (request) => fleet.due(request.query));
  app.post("/api/status-updates", async (request) => fleet.updateStatuses(actorOf(request)));
}
