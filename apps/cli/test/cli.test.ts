import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { execPath } from "node:process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Array, Effect, FileSystem, Option, Result, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RecordLabel, TaxonName } from "robo-taxonomist";
import * as Documents from "../src/documents.ts";
import appPackage from "../package.json" with { type: "json" };
import * as TestJson from "./Json.ts";

const run = Effect.fn("CliTest.run")(
  function* (args: readonly string[], entry = "src/main.ts", stdin?: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const stdinBytes = stdin === undefined ? undefined : new TextEncoder().encode(stdin);

    const child = yield* spawner.spawn(
      ChildProcess.make(execPath, [entry, ...args], {
        env: { NO_COLOR: "1" },
        extendEnv: false,
        stdin: stdinBytes === undefined ? "ignore" : Stream.succeed(stdinBytes),
      }),
    );

    const [stdout, stderr, code] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    );

    return { stdout, stderr, code };
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);

it.effect("compares identical labels without model configuration", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare", "labels", "Voucher A17", "Voucher A17"]);
    expect(result).toEqual({ stdout: "true\n", stderr: "", code: 0 });
  }),
);

it.live.each([
  { command: ["compare", "labels", "A17", "A17"] },
  { command: ["mem", "part", "--target", "Quercus", "--model", "custom/model"] },
])("fails with a diagnostic when the primary stdout reader is closed: $command", ({ command }) =>
  Effect.gen(function* () {
    const result = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const child = spawn(execPath, ["src/main.ts", ...command], {
          env: { NO_COLOR: "1", TYPESAFE_API_KEY: "fixture-key" },
          stdio: ["ignore", "pipe", "pipe"],
        });

        const closed = new Promise<Result.Result<{ code: number | null; stderr: string }, Error>>(
          (resolve) => {
            let stderr = "";
            let failure: Error | undefined;

            child.stderr.setEncoding("utf8");
            child.stderr.on("data", (chunk: string) => {
              stderr += chunk;
            });
            child.on("error", (error) => {
              failure = error;
            });
            child.once("close", (code) => {
              resolve(
                failure === undefined ? Result.succeed({ code, stderr }) : Result.fail(failure),
              );
            });
          },
        );

        return { child, closed };
      }),
      ({ child, closed }) =>
        Effect.gen(function* () {
          child.stdout.destroy();
          const result = yield* Effect.promise(() => closed);

          return yield* Effect.fromResult(result);
        }).pipe(Effect.timeout("3 seconds")),
      ({ child, closed }) =>
        Effect.gen(function* () {
          if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
          }

          yield* Effect.promise(() => closed).pipe(
            Effect.timeout("1 second"),
            Effect.interruptible,
          );
        }),
    );

    expect(result.code).not.toBeNull();
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("Cannot write results to stdout");
  }),
);

it.effect("reports missing provider credentials on stderr without starting inference", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "compare",
      "identity",
      "Quercus",
      "Fagus",
      "--model",
      "custom/model",
    ]);

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("TYPESAFE_API_KEY");
  }),
);

it.effect("shows foreground server configuration without acquiring credentials", () =>
  Effect.gen(function* () {
    const result = yield* run(["server", "--help"]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");

    for (const flag of [
      "--host",
      "--port",
      "--max-body-bytes",
      "--request-timeout-ms",
      "--max-json-depth",
      "--max-records",
      "--max-targets",
      "--max-record-target-pairs",
      "--batch-size",
      "--concurrency",
      "--model",
    ]) {
      expect(result.stdout).toContain(flag);
    }

    expect(result.stdout).toContain("127.0.0.1");
    expect(result.stdout).toContain("TYPESAFE_API_KEY");

    for (const [flag, value] of [
      ["--host", "127.0.0.1"],
      ["--port", "3000"],
      ["--max-body-bytes", "1048576"],
      ["--request-timeout-ms", "60000"],
      ["--max-json-depth", "64"],
      ["--max-records", "1000"],
      ["--max-targets", "100"],
      ["--max-record-target-pairs", "10000"],
      ["--batch-size", "16"],
      ["--concurrency", "1"],
    ] as const) {
      const option = result.stdout
        .split("\n")
        .find((line) => line.trimStart().startsWith(`${flag} `));

      expect(option).toContain(value);
    }
  }),
);

it.effect.each([
  { args: ["server"], configuration: "ROBO_TAXONOMIST_MODEL" },
  { args: ["server", "--model", "fixture-model"], configuration: "TYPESAFE_API_KEY" },
])(
  "requires startup model configuration before binding a server: $configuration",
  ({ args, configuration }) =>
    Effect.gen(function* () {
      const result = yield* run(args);

      expect(result.code).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(configuration);
    }),
);

it.effect.each([
  { flag: "--port", value: "65536" },
  { flag: "--max-body-bytes", value: "0" },
  { flag: "--request-timeout-ms", value: "0" },
  { flag: "--max-json-depth", value: "0" },
  { flag: "--max-records", value: "0" },
  { flag: "--max-targets", value: "0" },
  { flag: "--max-record-target-pairs", value: "0" },
  { flag: "--batch-size", value: "0" },
  { flag: "--concurrency", value: "0" },
  { flag: "--host", value: "" },
])("rejects invalid server settings before startup: $flag", ({ flag, value }) =>
  Effect.gen(function* () {
    const result = yield* run(["server", "--model", "fixture-model", flag, value]);

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(flag);
  }),
);

it.effect.each([
  { path: ["compare", "identity"] },
  { path: ["compare", "rank"] },
  { path: ["cmp", "within"] },
  { path: ["set", "relation"] },
  { path: ["membership", "check"] },
  { path: ["mem", "part"] },
  { path: ["mem", "all"] },
  { path: ["mem", "any"] },
  { path: ["mem", "none"] },
  { path: ["classify"] },
  { path: ["cls"] },
])("shows model-backed command help without configuration or credentials: $path", ({ path }) =>
  Effect.gen(function* () {
    const result = yield* run([...path, "--help"]);
    expect(result).toMatchObject({ code: 0, stderr: "" });

    for (const text of [
      "--model",
      "ROBO_TAXONOMIST_MODEL",
      "TYPESAFE_API_KEY",
      "--format",
      "--no-header",
    ]) {
      expect(result.stdout).toContain(text);
    }
  }),
);

it.effect("requires model selection instead of inventing a default", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare", "identity", "Quercus", "Fagus"]);
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("ROBO_TAXONOMIST_MODEL");
  }),
);

it.effect.each([
  { args: ["compare", "identity", "Quercus", "Fagus", "--model", "   "] },
  { args: ["compare", "identity", "Quercus", "Fagus", "Betula", "--model", "custom/model"] },
  { args: ["compare", "containment", "Quercus", "Fagaceae", "Betula", "--model", "custom/model"] },
  { args: ["compare", "rank", "A17", "B42", "--model", "custom/model"] },
  { args: ["compare", "rank", "A17", "B42", "--rank", "strain", "--model", "custom/model"] },
])("rejects invalid scalar arity or configuration without primary output: $args", ({ args }) =>
  Effect.gen(function* () {
    const result = yield* run(args);
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toBe("");
  }),
);

it.effect("constructs a symbolic taxon set without model configuration", () =>
  Effect.gen(function* () {
    const result = yield* run(["set", "create", "--target", "Quercus"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");

    const expectedTaxon = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expectedTaxon);
    expect(decoded).toHaveProperty("_tag", "Taxon");
    expect(decoded).toHaveProperty("record.scientificName", "Quercus");
  }),
);

it.effect("preserves repeated target occurrences and exact names in one flat union", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "set",
      "create",
      "--target",
      " Quercus ",
      "--target",
      "Fagus",
      "--target",
      " Quercus ",
    ]);

    expect(result.code).toBe(0);

    const expectedOak = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make(" Quercus ") }),
    });

    const expectedBeech = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagus") }),
    });

    const expected = Documents.SetDocument.cases.Union.make({
      operands: [expectedOak, expectedBeech, expectedOak],
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expected);
    expect(decoded).toHaveProperty("_tag", "Union");
    expect(decoded).toHaveProperty("operands.0._tag", "Taxon");
    expect(decoded).toHaveProperty("operands.1._tag", "Taxon");
    expect(decoded).toHaveProperty("operands.2._tag", "Taxon");
    expect(decoded).toHaveProperty("operands.0.record.scientificName", " Quercus ");
    expect(decoded).toHaveProperty("operands.2.record.scientificName", " Quercus ");
  }),
);

it.effect(
  "constructs ten thousand newline targets without a serialization crash or diagnostic stdout",
  () =>
    Effect.gen(function* () {
      const result = yield* run(
        ["set", "create", "--targets-file", "-"],
        undefined,
        "Quercus\n".repeat(10_000),
      );

      expect(result).toMatchObject({ code: 0, stderr: "" });

      const document = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.Struct({ operands: Schema.Array(Schema.Json) })),
      )(result.stdout);

      expect(document.operands).toHaveLength(10_000);
      const first = Array.head(document.operands).pipe(Option.getOrThrow);
      const last = Array.get(document.operands, 9_999).pipe(Option.getOrThrow);

      const expectedTaxon = Documents.SetDocument.cases.Taxon.make({
        record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
      });

      expect(first).toEqual(expectedTaxon);
      expect(last).toEqual(expectedTaxon);

      const restored = yield* run(
        ["set", "create", "--targets-file", "-", "--targets-format", "json"],
        undefined,
        result.stdout,
      );

      expect(restored).toEqual(result);
    }),
);

it.effect("fails excessively nested imported expressions cleanly on stderr", () =>
  Effect.gen(function* () {
    const document =
      '{"_tag":"Union","operands":['.repeat(6_000) +
      '{"_tag":"Taxon","record":{"scientificName":"Quercus"}}' +
      ',{"_tag":"Empty"}]}'.repeat(6_000);

    const result = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      document,
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("stdin");
    expect(result.stderr).toContain("too deeply nested");
  }),
);

it.effect("reports excessively nested JSONL metadata without diagnostic stdout", () =>
  Effect.gen(function* () {
    const document =
      '{"scientificName":"Quercus","metadata":' +
      '{"child":'.repeat(20_000) +
      "null" +
      "}".repeat(20_000) +
      "}\n";

    const result = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "jsonl"],
      undefined,
      document,
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Cannot serialize output");
  }),
);

it.effect("reads ordinary newline targets from stdin without a format flag", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "create", "--targets-file", "-"],
      undefined,
      "Quercus\r\n Fagus \n",
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");

    const expectedOak = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expectedBeech = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make(" Fagus ") }),
    });

    const expected = Documents.SetDocument.cases.Union.make({
      operands: [expectedOak, expectedBeech],
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expected);
  }),
);

it.effect("reports an invalid target's input line on stderr without emitting a set", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "create", "--targets-file", "-"],
      undefined,
      "Quercus\n   \nFagus\n",
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("stdin:2");
  }),
);

it.effect(
  "reads literal targets first, then files in their supplied order without sniffing literals",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const first = `${directory}/first.txt`;
      const second = `${directory}/second.txt`;
      yield* fs.writeFileString(first, "Quercus\n");
      yield* fs.writeFileString(second, "Fagus\n");

      const result = yield* run([
        "set",
        "create",
        "--targets-file",
        first,
        "--target",
        first,
        "--targets-file",
        second,
      ]);

      expect(result).toMatchObject({ code: 0, stderr: "" });

      const expectedLiteral = Documents.SetDocument.cases.Taxon.make({
        record: Documents.RecordDocument.make({ scientificName: TaxonName.make(first) }),
      });

      const expectedOak = Documents.SetDocument.cases.Taxon.make({
        record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
      });

      const expectedBeech = Documents.SetDocument.cases.Taxon.make({
        record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagus") }),
      });

      const expected = Documents.SetDocument.cases.Union.make({
        operands: [expectedLiteral, expectedOak, expectedBeech],
      });

      const decoded = yield* TestJson.decode(result.stdout);
      expect(decoded).toEqual(expected);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "reads structured target stdin when explicitly selected and preserves arbitrary JSON metadata",
  () =>
    Effect.gen(function* () {
      const record = {
        taxonId: { taxonomy: "ncbi", id: "9606", release: "2026", curator: { name: "caller" } },
        sample: "A17",
        abundance: 7.5,
        metadata: { flags: [true, null, "unchanged"] },
      };

      const input = yield* TestJson.encode([record, record]);

      const result = yield* run(
        ["set", "create", "--targets-file", "-", "--targets-format", "json"],
        undefined,
        input,
      );

      expect(result).toMatchObject({ code: 0, stderr: "" });

      const expectedRecord = Documents.RecordDocument.make({
        taxonId: { taxonomy: "ncbi", id: "9606", release: "2026", curator: { name: "caller" } },
        sample: "A17",
        abundance: 7.5,
        metadata: { flags: [true, null, "unchanged"] },
      });

      const expected = Documents.SetDocument.cases.Union.make({
        operands: [
          Documents.SetDocument.cases.Taxon.make({ record: expectedRecord }),
          Documents.SetDocument.cases.Taxon.make({ record: expectedRecord }),
        ],
      });

      const decoded = yield* TestJson.decode(result.stdout);
      expect(decoded).toEqual(expected);
    }),
);

it.effect("fails structured target decoding without falling back to a text name", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      "not JSON\n",
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("stdin");
    expect(result.stderr).toContain("JSON");
  }),
);

it.effect("uses a named file's JSON suffix unless an explicit encoding overrides it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const path = `${directory}/targets.json`;
    yield* fs.writeFileString(path, '[{"label":"Voucher A17","abundance":3}]');
    const detected = yield* run(["set", "create", "--targets-file", path]);
    expect(detected).toMatchObject({ code: 0, stderr: "" });

    const expectedDetected = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        label: RecordLabel.make("Voucher A17"),
        abundance: 3,
      }),
    });

    const decodedDetected = yield* TestJson.decode(detected.stdout);
    expect(decodedDetected).toEqual(expectedDetected);

    const overridden = yield* run([
      "set",
      "create",
      "--targets-file",
      path,
      "--targets-format",
      "text",
    ]);

    expect(overridden).toMatchObject({ code: 0, stderr: "" });

    const expectedOverridden = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        scientificName: TaxonName.make('[{"label":"Voucher A17","abundance":3}]'),
      }),
    });

    const decodedOverridden = yield* TestJson.decode(overridden.stdout);
    expect(decodedOverridden).toEqual(expectedOverridden);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("reloads generated multi-operand union artifacts through structured target stdin", () =>
  Effect.gen(function* () {
    const created = yield* run([
      "set",
      "create",
      "--target",
      "Quercus",
      "--target",
      "Fagus",
      "--target",
      "Quercus",
    ]);

    expect(created).toMatchObject({ code: 0, stderr: "" });

    const restored = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      created.stdout,
    );

    expect(restored).toEqual(created);
  }),
);

it.effect("constructs a directed difference from explicit left and right targets", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "set",
      "difference",
      "--left-target",
      "Fagaceae",
      "--right-target",
      "Quercus",
    ]);

    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedLeft = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagaceae") }),
    });

    const expectedRight = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expectedDifference = Documents.SetDocument.cases.Difference.make({
      left: expectedLeft,
      right: expectedRight,
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expectedDifference);
    expect(decoded).toHaveProperty("_tag", "Difference");
    expect(decoded).toHaveProperty("left._tag", "Taxon");
    expect(decoded).toHaveProperty("right._tag", "Taxon");
  }),
);

it.effect("unions two supplied set operands without simplifying repeated targets", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "set",
      "union",
      "--left-target",
      "Quercus",
      "--right-target",
      "Quercus",
    ]);

    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedOak = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expected = Documents.SetDocument.cases.Union.make({
      operands: [expectedOak, expectedOak],
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expected);
  }),
);

it.effect("intersects sets while retaining their native binary structure", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "set",
      "intersection",
      "--left-target",
      "Fagaceae",
      "--right-target",
      "Quercus",
    ]);

    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedLeft = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagaceae") }),
    });

    const expectedRight = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expectedIntersection = Documents.SetDocument.cases.Intersection.make({
      operands: [expectedLeft, expectedRight],
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expectedIntersection);
    expect(decoded).toHaveProperty("_tag", "Intersection");
    expect(decoded).toHaveProperty("operands.0._tag", "Taxon");
    expect(decoded).toHaveProperty("operands.1._tag", "Taxon");
  }),
);

it.effect("rejects shared stdin before reading either set operand", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "difference", "--left-targets-file", "-", "--right-targets-file", "-"],
      undefined,
      "Quercus\n",
    );

    expect(result.stdout).toBe("");
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("stdin can only be used once");
  }),
);

it.effect("reads identifying target records from a JSONL file without dropping metadata", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const path = `${directory}/targets.jsonl`;
    const first = { scientificName: "Quercus", notes: [1, null] };
    const second = { label: "voucher", scientificName: "Fagus", observed: { sample: "B" } };
    const firstText = yield* TestJson.encode(first);
    const secondText = yield* TestJson.encode(second);
    yield* fs.writeFileString(path, `${firstText}\n${secondText}\n`);
    const result = yield* run(["set", "create", "--targets-file", path]);
    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedOak = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        scientificName: TaxonName.make("Quercus"),
        notes: [1, null],
      }),
    });

    const expectedBeech = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        label: RecordLabel.make("voucher"),
        scientificName: TaxonName.make("Fagus"),
        observed: { sample: "B" },
      }),
    });

    const expected = Documents.SetDocument.cases.Union.make({
      operands: [expectedOak, expectedBeech],
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expected);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("reports unreadable target sources on stderr without emitting an artifact", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const path = `${directory}/missing.txt`;
    const result = yield* run(["set", "create", "--targets-file", path]);
    expect(result.stdout).toBe("");
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(path);
    expect(result.stderr).toContain("Cannot read target source");
  }).pipe(Effect.provide(NodeServices.layer)),
);

const ArtifactEmpty = Schema.TaggedStruct("Empty", {});

const ArtifactUnion = Schema.TaggedStruct("Union", { operands: Schema.Array(Schema.Unknown) });

const ArtifactIntersection = Schema.TaggedStruct("Intersection", {
  operands: Schema.Array(Schema.Unknown),
});

it.effect.each([
  { document: [{ sample: "unidentified" }] },
  { document: [{ label: " " }] },
  { document: [{ scientificName: "" }] },
  { document: [{ taxonId: { taxonomy: "ncbi" } }] },
  { document: ArtifactUnion.make({ operands: [] }) },
  { document: ArtifactUnion.make({ operands: [ArtifactEmpty.make({})] }) },
  { document: ArtifactIntersection.make({ operands: [ArtifactEmpty.make({})] }) },
  {
    document: ArtifactIntersection.make({
      operands: [ArtifactEmpty.make({}), ArtifactEmpty.make({}), ArtifactEmpty.make({})],
    }),
  },
])("rejects unidentified targets and unsupported artifact arities: $document", ({ document }) =>
  Effect.gen(function* () {
    const input = yield* TestJson.encode(document);

    const result = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      input,
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("stdin");
  }),
);

it.effect("accepts the concise diff alias with the same directed operands", () =>
  Effect.gen(function* () {
    const result = yield* run([
      "set",
      "diff",
      "--left-target",
      "Fagaceae",
      "--right-target",
      "Quercus",
    ]);

    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedLeft = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagaceae") }),
    });

    const expectedRight = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expected = Documents.SetDocument.cases.Difference.make({
      left: expectedLeft,
      right: expectedRight,
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expected);
  }),
);

it.effect("composes and reloads nested artifacts while retaining metadata and operand order", () =>
  Effect.gen(function* () {
    const record = { scientificName: "Fagaceae", metadata: { source: [null, "caller"] } };
    const input = yield* TestJson.encode([record]);

    const created = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      input,
    );

    expect(created.code).toBe(0);

    const difference = yield* run(
      [
        "set",
        "difference",
        "--left-targets-file",
        "-",
        "--left-targets-format",
        "json",
        "--right-target",
        "Quercus",
      ],
      undefined,
      created.stdout,
    );

    expect(difference).toMatchObject({ code: 0, stderr: "" });

    const intersection = yield* run(
      [
        "set",
        "intersection",
        "--left-target",
        "Fagus",
        "--right-targets-file",
        "-",
        "--right-targets-format",
        "json",
      ],
      undefined,
      difference.stdout,
    );

    expect(intersection).toMatchObject({ code: 0, stderr: "" });

    const expectedBeech = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Fagus") }),
    });

    const expectedFamily = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        scientificName: TaxonName.make("Fagaceae"),
        metadata: { source: [null, "caller"] },
      }),
    });

    const expectedOak = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({ scientificName: TaxonName.make("Quercus") }),
    });

    const expectedDifference = Documents.SetDocument.cases.Difference.make({
      left: expectedFamily,
      right: expectedOak,
    });

    const expectedIntersection = Documents.SetDocument.cases.Intersection.make({
      operands: [expectedBeech, expectedDifference],
    });

    const decoded = yield* TestJson.decode(intersection.stdout);
    expect(decoded).toEqual(expectedIntersection);

    const restored = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "json"],
      undefined,
      intersection.stdout,
    );

    expect(restored).toEqual(intersection);
  }),
);

it.effect.each([
  { args: ["set", "create"], stdin: undefined },
  { args: ["set", "create", "--targets-file", "-"], stdin: "" },
  { args: ["set", "create", "--targets-file", "-", "--targets-format", "json"], stdin: "[]" },
])("constructs an empty set from empty sources: $args", ({ args, stdin }) =>
  Effect.gen(function* () {
    const result = yield* run(args, undefined, stdin);
    expect(result).toEqual({ stdout: '{"_tag":"Empty"}\n', stderr: "", code: 0 });
  }),
);

it.effect("does not sniff JSON-looking stdin when text encoding is the default", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "create", "--targets-file", "-"],
      undefined,
      '[{"scientificName":"Quercus"}]\n',
    );

    expect(result).toMatchObject({ code: 0, stderr: "" });

    const expectedTaxon = Documents.SetDocument.cases.Taxon.make({
      record: Documents.RecordDocument.make({
        scientificName: TaxonName.make('[{"scientificName":"Quercus"}]'),
      }),
    });

    const decoded = yield* TestJson.decode(result.stdout);
    expect(decoded).toEqual(expectedTaxon);
  }),
);

it.effect("shows target formats, saved sets and an example in create help", () =>
  Effect.gen(function* () {
    const result = yield* run(["set", "create", "--help"]);
    expect(result).toMatchObject({ code: 0, stderr: "" });

    for (const text of [
      "--targets-file",
      ".json",
      ".jsonl",
      "stdin defaults to text",
      "JSON",
      "--target Quercus",
    ]) {
      expect(result.stdout).toContain(text);
    }
  }),
);

it.effect.each(["difference", "union", "intersection"] as const)(
  "teaches both operands' source rules in %s help",
  (operation) =>
    Effect.gen(function* () {
      const result = yield* run(["set", operation, "--help"]);
      expect(result).toMatchObject({ code: 0, stderr: "" });

      for (const text of ["--left-target", "--right-targets-file", ".jsonl", "JSON", "stdin"]) {
        expect(result.stdout).toContain(text);
      }
    }),
);

it.effect("reports the failing JSONL record line instead of treating it as a target name", () =>
  Effect.gen(function* () {
    const result = yield* run(
      ["set", "create", "--targets-file", "-", "--targets-format", "jsonl"],
      undefined,
      '{"scientificName":"Quercus"}\n{"sample":"unidentified"}\n',
    );

    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("stdin:2");
  }),
);

it.effect.each([
  { args: ["set", "create", "--targets-file", "-", "--targets-file", "-"] },
  { args: ["set", "union", "--left-targets-file", "-", "--right-targets-file", "-"] },
  { args: ["set", "intersection", "--left-targets-file", "-", "--right-targets-file", "-"] },
])("rejects duplicate stdin across target sources: $args", ({ args }) =>
  Effect.gen(function* () {
    const result = yield* run(args, undefined, "Quercus\n");
    expect(result.stdout).toBe("");
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("stdin can only be used once");
  }),
);

it.effect("rejects a blank label without writing primary output", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare", "labels", "   ", "Voucher A17"]);
    expect(result.stdout).toBe("");
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("nonblank record label");
  }),
);

it.effect("accepts cmp as the compare command alias", () =>
  Effect.gen(function* () {
    const result = yield* run(["cmp", "labels", "Voucher A17", "Voucher A17"]);
    expect(result).toEqual({ stdout: "true\n", stderr: "", code: 0 });
  }),
);

it.effect("runs the built JavaScript executable entry", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare", "labels", "Voucher A17", "Voucher A17"], "dist/main.js");
    expect(result).toEqual({ stdout: "true\n", stderr: "", code: 0 });
  }),
);

it.effect("runs the executable bin entry through its shebang", () =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const child = yield* spawner.spawn(
      ChildProcess.make("./dist/main.js", ["compare", "labels", "A17", "A17"], {
        env: { PATH: dirname(execPath), NO_COLOR: "1" },
        extendEnv: false,
        stdin: "ignore",
      }),
    );

    const stdout = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString);
    expect(stdout).toBe("true\n");

    const exitCode = yield* child.exitCode;
    expect(exitCode).toBe(0);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("shows help without credentials or interaction and offers the opt-in wizard", () =>
  Effect.gen(function* () {
    const result = yield* run(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("robo-taxonomist");
    expect(result.stdout).toContain("compare");
    expect(result.stdout).toContain("--wizard");
  }),
);

it.effect.each([
  { path: [], commands: ["compare", "set", "membership", "classify", "server"] },
  { path: ["compare"], commands: ["labels", "identity", "rank", "containment"] },
  { path: ["set"], commands: ["create", "difference", "union", "intersection", "relation"] },
  { path: ["membership"], commands: ["check", "partition", "all", "any", "none"] },
])("keeps the $path command menu to one summary line per subcommand", ({ path, commands }) =>
  Effect.gen(function* () {
    const result = yield* run([...path, "--help"]);
    const menu = Array.get(result.stdout.split("SUBCOMMANDS\n"), 1).pipe(Option.getOrThrow);

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(menu).toBeDefined();

    const entries = menu
      .trimEnd()
      .split("\n")
      .filter((line) => line.trim() !== "");

    expect(entries).toHaveLength(commands.length);

    for (const command of commands) {
      expect(entries.some((line) => line.startsWith(`  ${command}`))).toBe(true);
    }
  }),
);

it.effect.each([
  { path: ["classify"] },
  { path: ["server"] },
  { path: ["membership", "partition"] },
  { path: ["membership", "all"] },
])("shows options and examples in $path help", ({ path }) =>
  Effect.gen(function* () {
    const result = yield* run([...path, "--help"]);

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("EXAMPLES");
    expect(result.stdout).toContain("--model");
  }),
);

it.effect("preserves label whitespace when testing equality", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare", "labels", "Voucher A17 ", "Voucher A17"]);
    expect(result).toEqual({ stdout: "false\n", stderr: "", code: 0 });
  }),
);

it.effect("reports the application version without credentials", () =>
  Effect.gen(function* () {
    const result = yield* run(["--version"]);
    expect(result).toMatchObject({ stderr: "", code: 0 });
    expect(result.stdout).toContain(appPackage.version);
  }),
);

it.effect("shows group help without executing a comparison", () =>
  Effect.gen(function* () {
    const result = yield* run(["compare"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("USAGE");
  }),
);

it.effect.each([
  { args: ["compare", "labels", "Voucher A17"] },
  { args: ["compare", "labels", "Voucher A17", "Voucher B42", "Voucher C99"] },
  { args: ["compare", "labels", "Voucher A17", "Voucher B42", "--unknown"] },
])("rejects invalid operands or flags without primary output: $args", ({ args }) =>
  Effect.gen(function* () {
    const result = yield* run(args);
    expect(result.stdout).toBe("");
    expect(result.code).not.toBe(0);
    expect(result.stderr).not.toBe("");
  }),
);
