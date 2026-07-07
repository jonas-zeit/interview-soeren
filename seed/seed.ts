import { CreateBucketCommand, ListBucketsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import mssql from "mssql";
import parquet from "parquetjs-lite";

const MSSQL_HOST = process.env.MSSQL_HOST ?? "mssql";
const MSSQL_PORT = Number(process.env.MSSQL_PORT ?? "1433");
const MSSQL_USER = process.env.MSSQL_USER ?? "sa";
const MSSQL_PASSWORD = process.env.MSSQL_PASSWORD ?? "Str0ng_Plant_Password!";
const MSSQL_DATABASE = process.env.MSSQL_DATABASE ?? "PlantOps";
const S3_ENDPOINT = process.env.S3_ENDPOINT ?? "http://minio:9000";
const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY ?? "minioadmin";
const S3_SECRET_KEY = process.env.S3_SECRET_KEY ?? "minioadmin";
const S3_BUCKET = process.env.S3_BUCKET ?? "plant-exports";

const models = ["i4 eDrive40", "iX xDrive50", "330e Touring", "M3 Competition", "X5 xDrive45e", "i5 M60"];
const lines = ["L1", "L2", "L3"];
const workstations = [
  ["WS-BODY-01", "L1", "Body framing cell", "body"],
  ["WS-BODY-02", "L2", "Body side assembly", "body"],
  ["WS-PAINT-03", "L1", "Paint inspection", "paint"],
  ["WS-PAINT-04", "L3", "Clear coat booth", "paint"],
  ["WS-BATT-02", "L2", "Battery marriage", "assembly"],
  ["WS-TRIM-05", "L3", "Interior trim", "assembly"],
  ["WS-QA-01", "L2", "Final quality gate", "quality"],
  ["WS-QA-02", "L3", "Road test dispatch", "quality"],
] as const;

function isoAt(base: Date, minutes: number) {
  return new Date(base.getTime() + minutes * 60_000).toISOString().slice(0, 19);
}

function vinFor(index: number) {
  const prefixes = ["WBA8E9G50JNU", "WBY1Z8C58GVX", "WBA5A7C55GGX", "WBS33AZ00PCM"];
  return `${prefixes[index % prefixes.length]}${String(12300 + index).padStart(5, "0")}`;
}

function sqlString(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlValue(value: string | number | boolean | null) {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return sqlString(value);
}

async function connectMssql(database = "master") {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      return await mssql.connect({
        server: MSSQL_HOST,
        port: MSSQL_PORT,
        user: MSSQL_USER,
        password: MSSQL_PASSWORD,
        database,
        options: {
          trustServerCertificate: true,
          encrypt: false,
        },
      });
    } catch (error) {
      if (attempt === 29) throw error;
      await Bun.sleep(2000);
    }
  }
  throw new Error("Could not connect to MSSQL");
}

async function insertRows(pool: mssql.ConnectionPool, tableName: string, rows: Array<Array<string | number | boolean | null>>) {
  if (rows.length === 0) return;
  const values = rows.map((row) => `(${row.map(sqlValue).join(",")})`).join(",");
  await pool.request().query(`INSERT INTO ${tableName} VALUES ${values}`);
}

async function seedMssql() {
  const master = await connectMssql("master");
  await master.request().query(`IF DB_ID(${sqlString(MSSQL_DATABASE)}) IS NULL CREATE DATABASE ${MSSQL_DATABASE}`);
  await master.close();

  const pool = await connectMssql(MSSQL_DATABASE);
  try {
    const statements = [
      "DROP TABLE IF EXISTS dbo.ShiftSchedules",
      "DROP TABLE IF EXISTS dbo.Parts",
      "DROP TABLE IF EXISTS dbo.Suppliers",
      "DROP TABLE IF EXISTS dbo.Workstations",
      "DROP TABLE IF EXISTS dbo.ProductionOrders",
      `CREATE TABLE dbo.ProductionOrders (
        order_id NVARCHAR(40) PRIMARY KEY,
        vin NVARCHAR(32) NOT NULL,
        model NVARCHAR(80) NOT NULL,
        target_quantity INT NOT NULL,
        produced_quantity INT NOT NULL,
        status NVARCHAR(30) NOT NULL,
        planned_start DATETIME2 NOT NULL,
        planned_end DATETIME2 NOT NULL
      )`,
      `CREATE TABLE dbo.Workstations (
        workstation_id NVARCHAR(40) PRIMARY KEY,
        line_id NVARCHAR(20) NOT NULL,
        name NVARCHAR(120) NOT NULL,
        station_type NVARCHAR(50) NOT NULL,
        active BIT NOT NULL
      )`,
      `CREATE TABLE dbo.Suppliers (
        supplier_id NVARCHAR(40) PRIMARY KEY,
        name NVARCHAR(120) NOT NULL,
        country NVARCHAR(60) NOT NULL,
        risk_level NVARCHAR(20) NOT NULL
      )`,
      `CREATE TABLE dbo.Parts (
        part_id NVARCHAR(40) PRIMARY KEY,
        part_number NVARCHAR(80) NOT NULL,
        name NVARCHAR(120) NOT NULL,
        supplier_id NVARCHAR(40) NOT NULL,
        category NVARCHAR(80) NOT NULL
      )`,
      `CREATE TABLE dbo.ShiftSchedules (
        shift_id NVARCHAR(40) PRIMARY KEY,
        line_id NVARCHAR(20) NOT NULL,
        starts_at DATETIME2 NOT NULL,
        ends_at DATETIME2 NOT NULL,
        supervisor NVARCHAR(120) NOT NULL
      )`,
    ];
    for (const statement of statements) {
      await pool.request().query(statement);
    }

    await insertRows(
      pool,
      "dbo.ProductionOrders",
      Array.from({ length: 48 }, (_, offset) => {
        const index = offset + 1;
        const target = 70 + (index % 5) * 18;
        return [
          `PO-${1000 + index}`,
          vinFor(index),
          models[index % models.length],
          target,
          target - (index % 4),
          ["complete", "complete", "in_progress", "blocked"][index % 4],
          isoAt(new Date("2026-06-23T06:00:00Z"), index * 95),
          isoAt(new Date("2026-06-23T14:00:00Z"), index * 95),
        ];
      }),
    );

    await insertRows(pool, "dbo.Workstations", workstations.map(([id, line, name, type]) => [id, line, name, type, true]));

    const suppliers = [
      ["SUP-10", "Rhein Electronics", "Germany", "low"],
      ["SUP-11", "Alpine Castings", "Austria", "medium"],
      ["SUP-12", "Nordic Battery Systems", "Sweden", "medium"],
      ["SUP-13", "Danube Seat Systems", "Hungary", "low"],
      ["SUP-14", "Bavarian Sensorik", "Germany", "low"],
      ["SUP-15", "Milano Trim Works", "Italy", "medium"],
      ["SUP-16", "Iberia Harness Co", "Spain", "medium"],
      ["SUP-17", "Silesia Glass", "Poland", "low"],
      ["SUP-18", "Fjord Charging Components", "Norway", "medium"],
      ["SUP-19", "Rhine Robotics", "Germany", "low"],
    ];
    await insertRows(pool, "dbo.Suppliers", suppliers);

    const partCategories = ["battery", "electronics", "chassis", "interior", "paint", "drivetrain", "safety"];
    await insertRows(
      pool,
      "dbo.Parts",
      Array.from({ length: 60 }, (_, offset) => {
        const index = offset + 1;
        const category = partCategories[index % partCategories.length];
        return [`PART-${String(index).padStart(3, "0")}`, `${category.toUpperCase().slice(0, 4)}-${7000 + index}`, `${category} component ${index}`, suppliers[index % suppliers.length][0], category];
      }),
    );

    await insertRows(
      pool,
      "dbo.ShiftSchedules",
      Array.from({ length: 18 }, (_, index) => {
        const day = Math.floor(index / 6);
        const line = lines[Math.floor((index % 6) / 2)];
        const slot = (index % 2) + 1;
        const hour = slot === 1 ? 6 : 14;
        return [
          `SHIFT-${day}-${line}-${slot}`,
          line,
          isoAt(new Date(Date.UTC(2026, 5, 23 + day, hour, 0)), 0),
          isoAt(new Date(Date.UTC(2026, 5, 23 + day, hour + 8, 0)), 0),
          ["Marta Keller", "Jonas Weber", "Amir Schuster", "Lea Roth", "Nina Hartmann"][(day + slot) % 5],
        ];
      }),
    );
  } finally {
    await pool.close();
  }
}

function parquetSchemaFor(rows: Array<Record<string, unknown>>) {
  const fields: Record<string, { type: string; optional: boolean }> = {};
  for (const [key] of Object.entries(rows[0] ?? {})) {
    const sample = rows.find((row) => row[key] !== null && row[key] !== undefined)?.[key];
    fields[key] = {
      type: typeof sample === "number" ? "DOUBLE" : typeof sample === "boolean" ? "BOOLEAN" : "UTF8",
      optional: true,
    };
  }
  return new parquet.ParquetSchema(fields);
}

async function uploadParquet(s3: S3Client, key: string, rows: Array<Record<string, unknown>>) {
  const path = `/tmp/backend-interview-${key.replaceAll("/", "-")}.parquet`;
  const writer = await parquet.ParquetWriter.openFile(parquetSchemaFor(rows), path);
  for (const row of rows) {
    await writer.appendRow(row);
  }
  await writer.close();
  await s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: new Uint8Array(await Bun.file(path).arrayBuffer()) }));
  await Bun.file(path).delete().catch(() => undefined);
}

async function seedS3() {
  const s3 = new S3Client({
    endpoint: S3_ENDPOINT,
    region: "eu-central-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: S3_ACCESS_KEY,
      secretAccessKey: S3_SECRET_KEY,
    },
  });
  const buckets = await s3.send(new ListBucketsCommand({}));
  if (!buckets.Buckets?.some((bucket) => bucket.Name === S3_BUCKET)) {
    await s3.send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
  }

  const baseTime = new Date("2026-06-25T06:00:00Z");
  const lineEvents = Array.from({ length: 240 }, (_, offset) => {
    const index = offset + 1;
    const workstation = workstations[index % workstations.length];
    return {
      event_id: `EV-${String(index).padStart(4, "0")}`,
      line_id: workstation[1],
      workstation_id: workstation[0],
      vin: vinFor((index % 48) + 1),
      event_type: ["started", "completed", "held", "reworked"][index % 4],
      event_time: isoAt(baseTime, index * 6),
      operator_id: `OP-${100 + (index % 45)}`,
    };
  });

  const qualityChecks = Array.from({ length: 144 }, (_, offset) => {
    const index = offset + 1;
    const result = ["pass", "pass", "pass", "rework", "fail"][index % 5];
    return {
      check_id: `QC-${String(index).padStart(4, "0")}`,
      vin: vinFor((index % 48) + 1),
      station: ["body", "paint", "battery", "final", "road_test"][index % 5],
      check_type: ["gap", "surface", "voltage", "alignment", "software"][index % 5],
      result,
      defect_code: result === "pass" ? null : ["GAP-02", "ALIGN-07", "PAINT-11", "BATT-04"][index % 4],
      severity: result === "pass" ? "none" : ["low", "medium", "high"][index % 3],
      checked_at: isoAt(baseTime, index * 9),
    };
  });

  const metricNames = [
    ["temperature_c", "c", 38.0],
    ["humidity_pct", "pct", 44.0],
    ["cycle_seconds", "s", 88.0],
    ["queue_depth", "vehicles", 5.0],
    ["energy_kwh", "kwh", 12.0],
  ] as const;
  const machineMetrics = Array.from({ length: 360 }, (_, offset) => {
    const index = offset + 1;
    const [metricName, unit, baseValue] = metricNames[index % metricNames.length];
    const workstation = workstations[index % workstations.length];
    return {
      metric_id: `MM-${String(index).padStart(4, "0")}`,
      machine_id: workstation[0].replace("WS-", "M-"),
      line_id: workstation[1],
      metric_name: metricName,
      value: Math.round((baseValue + (index % 17) * 0.7) * 100) / 100,
      unit,
      recorded_at: isoAt(baseTime, index * 4),
    };
  });

  await uploadParquet(s3, "customer-a/line_events/2026-06-25/events.parquet", lineEvents);
  await uploadParquet(s3, "customer-a/quality_checks/2026-06-25/checks.parquet", qualityChecks);
  await uploadParquet(s3, "customer-a/machine_metrics/2026-06-25/metrics.parquet", machineMetrics);
}

await seedMssql();
await seedS3();
console.log("Seeded MSSQL and MinIO with synthetic plant data.");
