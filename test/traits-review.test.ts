import { NodeServices } from "@effect/platform-node";
import { Data, Effect, Exit, FileSystem, Path, Result, Schema } from "effect";
import { AiError, DecisionModel } from "effect/ai";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { it } from "@effect/vitest";
import { expect } from "vitest";
import { Trait, TraitsConfig } from "traits";
import { Source, SourceLocation } from "traits/Source";
import { TraitsContext } from "traits/TraitsContext";
import { TraitEvaluation, requiresReview } from "traits/TraitEvaluation";
import {
  assessmentExitCode,
  changedFiles,
  formatFinding,
  loadTraits,
  parseArgs,
  repositoryRoot,
  reviewFile,
  selectTraits,
} from "../tools/traits/review.ts";
import config from "../traits.ts";

const { Classify } = Data.taggedEnum<DecisionModel.ProviderClassifyAnswer>();

it("accepts the default, working-tree and pinned selection modes", () => {
  const sha = "a".repeat(40);
  expect(parseArgs([])).toEqual({ base: "main" });
  expect(parseArgs(["--base", "origin/main"])).toEqual({ base: "origin/main" });
  expect(parseArgs(["--base", sha, "--commit", sha])).toEqual({ base: sha, commit: sha });
  expect(() => parseArgs(["--base", "main", "--commit", sha])).toThrow();
});

it("reports the whole chunk, not an invented exact location", () => {
  const source = Array.from({ length: 205 }, (_, i) => `line ${i + 1}`).join("\n");

  const whole = Source.make({
    text: source,
    location: SourceLocation.cases.File.make({ path: "src/example.ts", startLine: 1 }),
  });

  const trait = Trait.Trait.make({
    name: Trait.TraitName.make("test-rule"),
    subject: "Code",
    requirement: "Be correct",
    purpose: "Correctness",
  });

  const evaluation = TraitEvaluation.make({
    trait,
    source: whole,
    assessment: {
      classification: "inconclusive",
      probabilities: { compliant: 0, violation: 0, "not-applicable": 0, inconclusive: 1 },
    },
  });

  expect(requiresReview(evaluation)).toBe(true);
  expect(assessmentExitCode([evaluation])).toBe(1);
  expect(assessmentExitCode([])).toBe(0);
  expect(formatFinding(evaluation)).toBe("src/example.ts: lines 1–205: inconclusive: test-rule");
});

it.effect(
  "reviews whole files and losslessly splits only when the evaluator rejects their size",
  () =>
    Effect.gen(function* () {
      const settings = yield* Schema.decodeEffect(TraitsConfig)(config);

      const requests: Array<DecisionModel.ProviderOptions> = [];

      const model = yield* DecisionModel.make({
        decide: ({ state, decisions }) => {
          requests.push({ state, decisions });

          const answer = Classify({
            label: "compliant",
            probabilities: { compliant: 1, violation: 0, "not-applicable": 0, inconclusive: 0 },
          });

          return Effect.succeed({
            answers: { "first-rule": answer, "second-rule": answer },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      });

      const context = TraitsContext.of({
        configRoot: ".",
        config: settings,
        excludes: [],
        asDecision: (effect) => effect,
        asFileRead: (effect) => effect,
      });

      const traits = ["first-rule", "second-rule"].map((name) =>
        Trait.Trait.make({
          name: Trait.TraitName.make(name),
          subject: "Code",
          requirement: "Be correct",
          purpose: "Correctness",
        }),
      );

      const run = (source: string) =>
        reviewFile({ path: "src/example.ts", source }, traits).pipe(
          Effect.provideService(TraitsContext, context),
          Effect.provideService(DecisionModel.DecisionModel, model),
        );

      const small = Array.from({ length: 205 }, (_, index) => `line ${index + 1}`).join("\n");

      const whole = yield* run(small);
      expect(whole).toHaveLength(2);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.state).toEqual({
        source: {
          text: small,
          location: SourceLocation.cases.File.make({ path: "src/example.ts", startLine: 1 }),
        },
      });
      expect(requests[0]?.decisions["first-rule"]?.instructions).toContain("first-rule");
      expect(requests[0]?.decisions["second-rule"]?.instructions).toContain("second-rule");

      requests.length = 0;

      const large =
        Array.from({ length: 120 }, (_, index) => `${index}: ${'😃"\\'.repeat(45)}`).join("\n") +
        "\n";

      const split = yield* run(large);

      const sources = split
        .filter((item) => item.trait.name === "first-rule")
        .map((item) => item.source);

      expect(sources.length).toBeGreaterThan(1);
      expect(sources.map((source) => source.text).join("\n")).toBe(large);

      let nextLine = 1;

      for (const source of sources) {
        expect(source.location).toEqual(
          SourceLocation.cases.File.make({
            path: "src/example.ts",
            startLine: nextLine,
          }),
        );
        nextLine += source.text.split("\n").length;
      }

      expect(split).toHaveLength(sources.length * traits.length);
      expect(requests).toHaveLength(sources.length);
      expect(requests.map((request) => request.state)).toEqual(
        sources.map((source) => ({ source })),
      );

      for (const request of requests) {
        expect(request.decisions).toEqual({
          "first-rule": request.decisions["first-rule"],
          "second-rule": request.decisions["second-rule"],
        });
        expect(request.decisions["first-rule"]?.instructions).toContain("first-rule");
        expect(request.decisions["second-rule"]?.instructions).toContain("second-rule");
      }

      requests.length = 0;

      const oversized = yield* run("😃".repeat(24_000)).pipe(Effect.exit);
      expect(Exit.isFailure(oversized)).toBe(true);
      expect(String(oversized)).toContain("src/example.ts:1");
      expect(requests).toHaveLength(0);

      const hugeTrait = Trait.Trait.make({
        name: Trait.TraitName.make("second-rule"),
        subject: "Code",
        requirement: "x".repeat(24_000),
        purpose: "Correctness",
      });

      const tooLarge = yield* reviewFile({ path: "src/example.ts", source: "one\ntwo" }, [
        ...traits.slice(0, 1),
        hugeTrait,
      ]).pipe(
        Effect.provideService(TraitsContext, context),
        Effect.provideService(DecisionModel.DecisionModel, model),
        Effect.exit,
      );

      expect(Exit.isFailure(tooLarge)).toBe(true);
      expect(String(tooLarge)).toContain("second-rule");
      expect(requests).toHaveLength(0);

      const reason = new AiError.UnknownError({ description: "fixture failure" });

      const failure = AiError.make({
        module: "TestProvider",
        method: "decide",
        reason,
      });

      let calls = 0;

      const failingModel = yield* DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.fail(failure);
        },
      });

      const failed = yield* reviewFile({ path: "src/example.ts", source: small }, traits).pipe(
        Effect.provideService(TraitsContext, context),
        Effect.provideService(DecisionModel.DecisionModel, failingModel),
        Effect.result,
      );

      expect(failed).toEqual(Result.fail(failure));
      expect(calls).toBe(1);
    }),
);

it.effect("validates every Markdown trait and its filename", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "traits-review-" });
    const dir = path.join(root, ".agents", "traits");
    yield* fs.makeDirectory(dir, { recursive: true });
    const original = yield* fs.readFileString(".agents/traits/avoid-nested-ternaries.md");
    yield* fs.writeFileString(path.join(dir, "wrong-name.md"), original);
    const invalid = yield* loadTraits(root).pipe(Effect.exit);
    expect(Exit.isFailure(invalid)).toBe(true);
    yield* fs.writeFileString(path.join(dir, "avoid-nested-ternaries.md"), original);
    yield* fs.remove(path.join(dir, "wrong-name.md"));
    const valid = yield* loadTraits(root);
    expect(valid.map((trait) => trait.name)).toEqual(["avoid-nested-ternaries"]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("selects untracked working files and reads pinned files from their commit", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "traits-git-" });

    const git = (...args: ReadonlyArray<string>) => {
      const command = ChildProcess.make("git", ["-C", root, ...args]);

      return spawner.string(command).pipe(Effect.map((output) => output.trim()));
    };

    yield* git("init", "-q");
    yield* git("config", "user.email", "test@example.invalid");
    yield* git("config", "user.name", "Test");
    yield* fs.makeDirectory(path.join(root, "src"));
    const nestedRoot = yield* repositoryRoot(path.join(root, "src"));
    const actualRoot = yield* fs.realPath(root);
    expect(nestedRoot).toBe(actualRoot);
    yield* fs.writeFileString(path.join(root, "src", "example.ts"), "base");
    yield* git("add", ".");
    yield* git("commit", "-qm", "base");
    const base = yield* git("rev-parse", "HEAD");
    yield* fs.writeFileString(path.join(root, "src", "example.ts"), "pinned");
    yield* git("commit", "-qam", "change");
    const commit = yield* git("rev-parse", "HEAD");
    yield* fs.writeFileString(path.join(root, "src", "example.ts"), "working");
    yield* fs.writeFileString(path.join(root, "src", "new.ts"), "untracked");
    yield* fs.writeFileString(path.join(root, ".gitignore"), "src/ignored.ts\n");
    yield* fs.writeFileString(path.join(root, "src", "ignored.ts"), "ignored");
    const pinned = yield* changedFiles({ base, commit }, [], true, root);
    expect(pinned).toEqual([{ path: "src/example.ts", source: "pinned" }]);
    const working = yield* changedFiles({ base }, ["src/new.ts"], true, root);
    expect(working).toEqual([{ path: "src/example.ts", source: "working" }]);
    const all = yield* changedFiles({ base }, [], true, root);
    expect(all.map((file) => file.path)).toEqual(["src/example.ts", "src/new.ts"]);
    const includingIgnored = yield* changedFiles({ base }, [], false, root);
    expect(includingIgnored.map((file) => file.path)).toContain("src/ignored.ts");
    const outside = yield* fs.makeTempFileScoped({ prefix: "traits-outside-" });
    yield* fs.symlink(outside, path.join(root, "src", "escape.ts"));
    const escaped = yield* changedFiles({ base }, [], true, root).pipe(Effect.exit);
    expect(Exit.isFailure(escaped)).toBe(true);
    yield* git("add", "src/escape.ts");
    yield* git("commit", "-qm", "symlink");
    const symlinkCommit = yield* git("rev-parse", "HEAD");

    const pinnedSymlink = yield* changedFiles({ base, commit: symlinkCommit }, [], true, root).pipe(
      Effect.exit,
    );

    expect(Exit.isFailure(pinnedSymlink)).toBe(true);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("rejects file directives without exception approval", () =>
  Effect.gen(function* () {
    const trait = Trait.Trait.make({
      name: Trait.TraitName.make("test-rule"),
      subject: "Code",
      requirement: "Be correct",
      purpose: "Correctness",
    });

    const source = [
      "// traits-ignore-file test-rule: fixture",
      ...Array.from({ length: 220 }, () => "code"),
    ].join("\n");

    const file = { path: "test/example.test.ts", source };
    const result = yield* selectTraits(file, [trait]).pipe(Effect.exit);
    expect(Exit.isFailure(result)).toBe(true);
  }),
);

it.effect("routes legacy policies by source, test and spec path", () =>
  Effect.gen(function* () {
    const make = (name: string) =>
      Trait.Trait.make({
        name: Trait.TraitName.make(name),
        subject: "Code",
        requirement: "Correct",
        purpose: "Quality",
      });

    const traits = [
      make("bound-and-filter-retries"),
      make("test-observable-behavior"),
      make("another-trait"),
    ];

    const source = yield* selectTraits({ path: "src/example.ts", source: "" }, traits);
    expect(source.map((trait) => trait.name)).toEqual([
      "bound-and-filter-retries",
      "another-trait",
    ]);

    for (const path of [
      "test/example.ts",
      "src/example.test.ts",
      "apps/demo/src/example.spec.ts",
    ]) {
      const selected = yield* selectTraits({ path, source: "" }, traits);
      expect(selected.map((trait) => trait.name)).toEqual([
        "test-observable-behavior",
        "another-trait",
      ]);
    }
  }),
);
