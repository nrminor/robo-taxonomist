import { NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer, Schema, Semaphore } from "effect";
import { FetchHttpClient } from "effect/http";
import { TraitsConfig } from "traits";
import { TraitsContext } from "traits/TraitsContext";
import * as TraitEvaluation from "traits/TraitEvaluation";
import config from "../../traits.ts";
import {
  ReviewInputError,
  assessmentExitCode,
  changedFiles,
  formatFinding,
  loadTraits,
  parseArgs,
  reviewFile,
  repositoryRoot,
} from "./review.ts";

const program = Effect.gen(function* () {
  const args = yield* Effect.try({
    try: () => parseArgs(process.argv.slice(2)),
    catch: (cause) => new ReviewInputError({ message: "Invalid arguments", cause }),
  });

  if (args === "help") {
    yield* Console.log("Usage: review:traits [--base <ref> [--commit <sha>] | --help]");

    return 0;
  }

  const settings = yield* Schema.decodeEffect(TraitsConfig)(config);
  const root = yield* repositoryRoot(process.cwd());
  const files = yield* changedFiles(args, settings.excludes, settings.excludeGitignored, root);
  const traits = yield* loadTraits(root);

  if (files.length === 0 || traits.length === 0) {
    yield* Console.log("No files or traits selected; no assessment performed.");

    return 0;
  }

  const semaphore = yield* Semaphore.make(
    settings.decisionConcurrency === "unbounded"
      ? Number.MAX_SAFE_INTEGER
      : settings.decisionConcurrency,
  );

  const fileSemaphore = yield* Semaphore.make(
    settings.fileReadConcurrency === "unbounded"
      ? Number.MAX_SAFE_INTEGER
      : settings.fileReadConcurrency,
  );

  const context = TraitsContext.of({
    configRoot: root,
    config: settings,
    excludes: settings.excludes,
    asDecision: semaphore.withPermits(1),
    asFileRead: fileSemaphore.withPermits(1),
  });

  const reviewed = yield* Effect.forEach(files, (file) => reviewFile(file, traits), {
    concurrency: "unbounded",
  }).pipe(
    Effect.provideService(TraitsContext, context),
    Effect.provide(
      config.layerDecisionModel.pipe(
        Layer.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
      ),
    ),
  );

  const results = reviewed.flat();

  if (results.length === 0) {
    yield* Console.log("No traits apply to the selected files; no assessment performed.");

    return 0;
  }

  const findings = results.filter(TraitEvaluation.requiresReview);
  yield* Effect.forEach(findings, (finding) => Console.error(formatFinding(finding)), {
    discard: true,
  });
  yield* Console.log(`Traits reviewed ${files.length} files: ${findings.length} findings.`);

  return assessmentExitCode(results);
}).pipe(
  Effect.catch((error) =>
    Console.error(`Traits review failed: ${String(error)}`).pipe(Effect.as(2)),
  ),
);

process.exitCode = await Effect.runPromise(program);
