import { NodeServices } from "@effect/platform-node";
import { Effect, Exit, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { it } from "@effect/vitest";
import { expect } from "vitest";
import { Trait } from "traits";
import { TraitEvaluation, requiresReview } from "traits/TraitEvaluation";
import {
  assessmentExitCode,
  changedFiles,
  chunks,
  formatFinding,
  loadTraits,
  parseArgs,
  repositoryRoot,
  selectTraits,
} from "../tools/traits/review.ts";

it("accepts the default, working-tree and pinned selection modes", () => {
  const sha = "a".repeat(40);
  expect(parseArgs([])).toEqual({ base: "main" });
  expect(parseArgs(["--base", "origin/main"])).toEqual({ base: "origin/main" });
  expect(parseArgs(["--base", sha, "--commit", sha])).toEqual({ base: sha, commit: sha });
  expect(() => parseArgs(["--base", "main", "--commit", sha])).toThrow();
});

it("reports the whole chunk, not an invented exact location", () => {
  const source = Array.from({ length: 205 }, (_, i) => `line ${i + 1}`).join("\n");
  const parts = chunks({ path: "src/example.ts", source });
  expect(parts).toHaveLength(2);
  const second = parts[1];
  expect(second).toBeDefined();

  if (second === undefined) return;

  const trait = Trait.Trait.make({
    name: Trait.TraitName.make("test-rule"),
    subject: "Code",
    requirement: "Be correct",
    purpose: "Correctness",
  });

  const evaluation = TraitEvaluation.make({
    trait,
    source: second,
    assessment: {
      classification: "inconclusive",
      probabilities: { compliant: 0, violation: 0, "not-applicable": 0, inconclusive: 1 },
    },
  });

  expect(requiresReview(evaluation)).toBe(true);
  expect(assessmentExitCode([evaluation])).toBe(1);
  expect(assessmentExitCode([])).toBe(0);
  expect(formatFinding(evaluation)).toBe("src/example.ts: lines 201–205: inconclusive: test-rule");
});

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
    expect(chunks(file)).toHaveLength(2);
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
