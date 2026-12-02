import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, matchesGlob, relative, resolve, sep } from "node:path";
import { Data, Effect, Result } from "effect";
import { Trait } from "traits";
import { Source, SourceLocation } from "traits/Source";
import * as TraitEvaluation from "traits/TraitEvaluation";
import { traitIgnores } from "traits/traitIgnores";

export class ReviewInputError extends Data.TaggedError("ReviewInputError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type Target = { readonly base: string; readonly commit?: string };

export type ReviewFile = { readonly path: string; readonly source: string };

const git = (...args: ReadonlyArray<string>) =>
  execFileSync("git", [...args], { encoding: "utf8" });

export const parseArgs = (args: ReadonlyArray<string>): Target | "help" => {
  if (args.length === 0) return { base: "main" };

  if (args.length === 1 && args[0] === "--help") return "help";

  if (args.length === 2 && args[0] === "--base" && args[1]) return { base: args[1] };

  if (
    args.length === 4 &&
    args[0] === "--base" &&
    args[1] &&
    args[2] === "--commit" &&
    args[3] &&
    /^[a-f0-9]{40}$/.test(args[1]) &&
    /^[a-f0-9]{40}$/.test(args[3])
  )
    return { base: args[1], commit: args[3] };
  throw new ReviewInputError({
    message: "Usage: review:traits [--base <ref> [--commit <sha>] | --help]",
  });
};

export const repositoryRoot = (directory: string) =>
  Effect.try({
    try: () => git("-C", directory, "rev-parse", "--show-toplevel").trim(),
    catch: (cause) => new ReviewInputError({ message: "Could not find repository root.", cause }),
  });

export const changedFiles = (
  input: Target,
  excludes: ReadonlyArray<string>,
  excludeGitignored = true,
  rootOverride?: string,
) =>
  Effect.try({
    try: () => {
      const root =
        rootOverride === undefined
          ? git("rev-parse", "--show-toplevel").trim()
          : realpathSync(rootOverride);

      const revision = input.commit ?? "HEAD";
      const mergeBase = git("-C", root, "merge-base", "--", input.base, revision).trim();
      const target = input.commit === undefined ? [] : [input.commit];

      const changed = git(
        "-C",
        root,
        "diff",
        "--no-ext-diff",
        "--no-renames",
        "--diff-filter=ACMT",
        "--name-only",
        "-z",
        mergeBase,
        ...target,
        "--",
      );

      const ignoreArgs = excludeGitignored ? ["--exclude-standard"] : [];

      const untracked =
        input.commit === undefined
          ? git("-C", root, "ls-files", "--others", ...ignoreArgs, "-z")
          : "";

      const paths = new Set([...changed.split("\0"), ...untracked.split("\0")]);

      return [...paths]
        .sort((a, b) => a.localeCompare(b))
        .flatMap((path) => {
          if (!/^(?:src|test|apps\/[^/]+\/(?:src|test))\/.*\.[cm]?tsx?$/.test(path)) return [];
          const absolute = resolve(root, path);

          if (
            excludes.some((pattern) =>
              matchesGlob(absolute, isAbsolute(pattern) ? pattern : resolve(root, pattern)),
            )
          )
            return [];

          if (input.commit !== undefined) {
            const entry = git(
              "-C",
              root,
              "--literal-pathspecs",
              "ls-tree",
              "-z",
              input.commit,
              "--",
              path,
            );

            if (!/^100(?:644|755) blob /.test(entry))
              throw new ReviewInputError({ message: `Not a regular file: ${path}` });

            return [
              { path, source: git("-C", root, "cat-file", "blob", `${input.commit}:${path}`) },
            ];
          }

          const actual = realpathSync(absolute);
          const withinRoot = relative(root, actual);

          if (withinRoot === ".." || withinRoot.startsWith(`..${sep}`) || isAbsolute(withinRoot))
            throw new ReviewInputError({
              message: `Review path resolves outside the repository: ${path}`,
            });

          return [{ path, source: readFileSync(actual, "utf8") }];
        });
    },
    catch: (cause) =>
      new ReviewInputError({
        message: "Could not read changed files; check the base ref and selected files.",
        cause,
      }),
  });

export const loadTraits = (root: string) =>
  Effect.gen(function* () {
    const dir = resolve(root, ".agents/traits");

    const paths = yield* Effect.try({
      try: () =>
        readdirSync(dir)
          .filter((name) => name.endsWith(".md"))
          .sort(),
      catch: (cause) =>
        new ReviewInputError({ message: "Could not list trait definitions.", cause }),
    });

    const traits = yield* Effect.forEach(paths, (name) =>
      Effect.gen(function* () {
        const path = resolve(dir, name);

        const text = yield* Effect.try({
          try: () => readFileSync(path, "utf8"),
          catch: (cause) => new ReviewInputError({ message: `Could not read ${path}`, cause }),
        });

        const trait = yield* Trait.parse(text, path);

        if (`${trait.name}.md` !== name)
          return yield* new ReviewInputError({
            message: `Trait name does not match filename: ${path}`,
          });

        return trait;
      }),
    );

    if (new Set(traits.map((trait) => trait.name)).size !== traits.length)
      return yield* new ReviewInputError({ message: "Duplicate trait names." });

    return traits;
  });

const sourceOnlyTraits = new Set([
  "bound-and-filter-retries",
  "bound-runtime-io-concurrency",
  "capture-unexpected-recovered-errors",
  "classify-http-status-before-decoding",
  "guard-writes-against-stale-reads",
  "inline-redundant-abstractions",
  "keep-effect-services-deep",
  "keep-external-work-outside-transactions",
  "share-caches-across-calls",
]);

export const selectTraits = (file: ReviewFile, traits: ReadonlyArray<Trait.Trait>) => {
  const ignored = traitIgnores(file.source);
  const rejected = traits.find((trait) => ignored.has(trait.name));

  if (rejected !== undefined) {
    const error = new ReviewInputError({
      message: `Unapproved traits-ignore-file directive for ${rejected.name} in ${file.path}; exception approval is required.`,
    });

    return Effect.fail(error);
  }

  const isTest = /(?:^|\/)test\/|[.](?:test|spec)[.]/.test(file.path);

  return Effect.succeed(
    traits.filter((trait) => {
      if (sourceOnlyTraits.has(trait.name)) return !isTest;

      if (trait.name === "test-observable-behavior") return isTest;

      return true;
    }),
  );
};

export const reviewFile = (file: ReviewFile, traits: ReadonlyArray<Trait.Trait>) =>
  Effect.gen(function* () {
    const active = yield* selectTraits(file, traits);

    const pending = [{ startLine: 1, lines: file.source.split("\n") }];
    const results: Array<TraitEvaluation.TraitEvaluation> = [];

    while (pending.length > 0) {
      const part = pending.shift();

      if (part === undefined) break;

      const location = SourceLocation.cases.File.make({
        path: file.path,
        startLine: part.startLine,
      });

      const source = Source.make({ text: part.lines.join("\n"), location });

      // The evaluator checks every trait's size before issuing any model requests.
      const evaluated = yield* TraitEvaluation.evaluateAll(active, source).pipe(
        Effect.map(Result.succeed),
        Effect.catchTag("TraitAssessmentTooLargeError", (error) =>
          Effect.succeed(Result.fail(error)),
        ),
      );

      if (Result.isSuccess(evaluated)) {
        results.push(...evaluated.success);
        continue;
      }

      if (part.lines.length === 1)
        return yield* new ReviewInputError({
          message: `Cannot review ${file.path}:${part.startLine}: this line and trait ${evaluated.failure.traitName} exceed the evaluator's byte budget.`,
          cause: evaluated.failure,
        });

      const midpoint = Math.floor(part.lines.length / 2);
      pending.unshift(
        { startLine: part.startLine, lines: part.lines.slice(0, midpoint) },
        { startLine: part.startLine + midpoint, lines: part.lines.slice(midpoint) },
      );
    }

    return results;
  });

export const formatFinding = (evaluation: TraitEvaluation.TraitEvaluation) => {
  const location = evaluation.source.location;
  const path = location?._tag === "File" ? location.path.replaceAll(/[\r\n\t]/g, " ") : "unknown";
  const start = location?._tag === "File" ? location.startLine : 1;
  const end = start + evaluation.source.text.split("\n").length - 1;

  return `${path}: lines ${start}–${end}: ${evaluation.assessment.classification}: ${evaluation.trait.name}`;
};

export const assessmentExitCode = (results: ReadonlyArray<TraitEvaluation.TraitEvaluation>) =>
  results.some(TraitEvaluation.requiresReview) ? 1 : 0;
