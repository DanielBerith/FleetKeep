# FleetKeep

Fleet maintenance and compliance. It tracks the odometer, services and documents of every vehicle, and works out which
ones may drive, which are due for something soon, and what they cost.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How a status is worked out

Every vehicle has a check for its licence, one for its roadworthy certificate, and one for each maintenance plan it
follows. A planned service is due after a distance or a number of months since the last one, whichever comes first.

| Status | When |
| --- | --- |
| `Grounded` | The licence, the certificate or a critical service is overdue |
| `Overdue` | Another service is overdue |
| `DueSoon` | A check is within its warning: 30 days for a document, or the distance and days set on the plan |
| `Roadworthy` | None of these |

A document is valid up to and including its expiry date. The status is worked out again whenever something about the
vehicle changes, and for all vehicles once a day.

## What is built

- **Vehicles** with an odometer, expiry dates and a calculated status. A vehicle out of service keeps its last status
  and takes no readings or services.
- **Maintenance plans** with an interval by distance, by months or both, a warning before it, and a flag for critical
  services.
- **Odometer readings** that can't go backwards. A reading can be entered late if it fits between the ones before and
  after it, and a mistaken one can be taken back.
- **Service records** with labour and parts, which reset the schedule of the plans they complete. Work that completes
  no plan is a repair. Voiding a service takes back its reading, its costs and its effect on the schedule.
- **Renewals** of licences and certificates, with their fees. Correcting a mistyped expiry date is a plain update.
- **Daily job** that updates the statuses, at start-up and then every day at a set time.
- **Due list**: what is overdue, within its warning, or expected in the coming days. The expected date of a service
  follows from how far the vehicle drove in the last 90 days.
- **Costs** per vehicle and month with the cost per kilometre, and a comparison of the fleet.
- **Status history** per vehicle, and the share of days that vehicles were not grounded.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Vehicle`, `ServiceSchedule`, `OdometerReading` and `ServiceRecord`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `ServiceDue` and `ServiceOverdue`, for a vehicle and a plan;
  - `LicenceExpiring`, for a licence or a roadworthy certificate;
  - `VehicleGrounded`, with the reasons.

  Each is published once, when the check or the status changes.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: ten months of driving and servicing for seven vehicles: one in every status, one out of service, planned
  services, a repair, a voided service and a renewal.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Driver assignment
- Fuel logs
- Fines
- Tyre tracking
- Workshop booking
- Telematics import

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and records.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5093`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `fleetkeep.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5093` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `fleetkeep.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `DAILY_JOB_ENABLED` | `true` | Update the statuses every day |
| `DAILY_JOB_TIME` | `03:00` | When to update them, in UTC |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: vehicle 1 is `VAN-01` and 4 is `TRUCK-02`, which is grounded. Plans are
1 `MINOR`, 2 `MAJOR` and 3 `BRAKES`.

```bash
TODAY=$(date -u +%F)

# The fleet today, and what is due in the next 60 days
curl http://localhost:5093/api/summary
curl "http://localhost:5093/api/due?days=60"

# Renew the certificate that grounded a truck
curl -X POST http://localhost:5093/api/vehicles/4/renewals -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"document":"Roadworthy","expiresOn":"2030-06-30","reference":"RW-100","fee":450}'

# Read an odometer, and record a minor service
curl -X POST http://localhost:5093/api/vehicles/1/readings -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"odometer":60000}'
curl -X POST http://localhost:5093/api/vehicles/1/services -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d "{\"date\":\"$TODAY\",\"odometer\":60050,\"description\":\"Minor service\",\"labour\":950,\"parts\":1180,\"planIds\":[1]}"

# Void that service again
curl -X POST http://localhost:5093/api/services/9/void -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"reason":"Entered for the wrong vehicle"}'

# Add a plan and have a vehicle follow it
curl -X POST http://localhost:5093/api/plans -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"TYRES","name":"Tyre rotation","intervalKm":12000}'
curl -X POST http://localhost:5093/api/vehicles/1/plans -H "X-Actor: user1" -H "Content-Type: application/json" -d '{"planId":5}'

# Update every status now, as the daily job does
curl -X POST http://localhost:5093/api/status-updates -H "X-Actor: user1"

# Costs, availability, and everything that happened to a vehicle
curl http://localhost:5093/api/vehicles/1/costs
curl http://localhost:5093/api/availability
curl "http://localhost:5093/api/audit?entityType=Vehicle&entityId=4"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/plans` | List maintenance plans (`search`, `isActive`, paging) |
| GET | `/api/plans/{id}` | One plan |
| POST | `/api/plans` | Create (`code`, `name`, `intervalKm` or `intervalMonths`, optional `warnKm`, `warnDays`, `isCritical`) |
| PUT | `/api/plans/{id}` | Change everything but the code |
| POST | `/api/plans/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/vehicles` | List (`search`, `status`, `planId`, `isActive`, paging) |
| GET | `/api/vehicles/{id}` | One vehicle with its checks |
| POST | `/api/vehicles` | Register (`code`, `description`, `licenceExpiry`, `roadworthyExpiry`, `odometer`) |
| PUT | `/api/vehicles/{id}` | Change the description and correct the expiry dates |
| POST | `/api/vehicles/{id}/activate`, `/deactivate` | Put in or out of service |
| POST | `/api/vehicles/{id}/plans` | Follow a plan (`planId`, optional `lastServiceOn`, `lastServiceOdometer`) |
| DELETE | `/api/vehicles/{id}/plans/{planId}` | Leave a plan |
| GET | `/api/vehicles/{id}/readings` | Odometer readings (paging) |
| POST | `/api/vehicles/{id}/readings` | Add a reading (`odometer`, optional `date`) |
| DELETE | `/api/vehicles/{id}/readings/{readingId}` | Take back a reading |
| GET | `/api/vehicles/{id}/renewals` | Renewals (paging) |
| POST | `/api/vehicles/{id}/renewals` | Renew a document (`document`, `expiresOn`, optional `reference`, `fee`) |
| GET | `/api/vehicles/{id}/status-history` | Status changes (paging) |
| POST | `/api/vehicles/{id}/services` | Record a service (`date`, `odometer`, `description`, optional `workshop`, `labour`, `parts`, `planIds`) |
| GET | `/api/vehicles/{id}/costs` | Costs per month (`from`, `to`) |
| GET | `/api/services` | List (`vehicleId`, `planId`, `status`, `from`, `to`, paging) |
| GET | `/api/services/{id}` | One service |
| POST | `/api/services/{id}/void` | Take back a service (`reason`) |
| GET | `/api/due` | What is due soon (`days`, `kind`, paging) |
| GET | `/api/summary` | Vehicles per status, with why some are grounded |
| GET | `/api/availability` | Share of days not grounded (`from`, `to`) |
| GET | `/api/costs` | Costs per vehicle (`from`, `to`) |
| POST | `/api/status-updates` | Update every status now |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `odometer_backwards`, `plan_not_followed` or
  `renewal_not_later`.

## Project layout

```
src/
  domain/          Service intervals, vehicle checks and statuses, odometer rules, costs
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, daily job, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
