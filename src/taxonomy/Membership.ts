import * as Decision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Iterable from "effect/Iterable";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AcceptancePolicy from "../AcceptancePolicy.ts";
import type { TaxonSet } from "../TaxonSet.ts";
import * as Errors from "../errors.ts";
import {
  TaxonomicRecord,
  TaxonName,
  Taxon,
  TaxonomyHint,
  taxonSetSchema,
  type CollectionOptions,
  type JudgmentOptions,
} from "../schemas.ts";
import * as TaxonSetGraph from "../TaxonSetGraph.ts";
import * as TaxonomyHints from "../TaxonomyHints.ts";
import {
  defaultCollectionExecution,
  describeRecord,
  recordInputSchema,
  type RecordInput,
} from "./RecordInput.ts";

/**
 * Describe a membership judgment and any target requiring clarification.
 *
 * @category schemas
 * @since 0.5.0
 */
export const TaxonMembershipJudgment = Schema.TaggedUnion({
  Member: {},
  NotMember: {},
  MixedMembership: {},
  MultipleTaxaInTarget: { target: Taxon },
  Undetermined: {},
});

/** Retain the concrete target record type on judgments that carry a taxon. */
export type WithTarget<J, T extends TaxonomicRecord> = J extends { readonly target: Taxon }
  ? { readonly [K in keyof J]: K extends "target" ? Taxon<T> : J[K] }
  : J;

/**
 * The membership outcome for a single record. A MultipleTaxaInTarget judgment
 * identifies the original taxon node that needs clarification.
 *
 * @category models
 * @since 0.1.0
 */
export type TaxonMembershipJudgment<T extends TaxonomicRecord = TaxonomicRecord> = WithTarget<
  typeof TaxonMembershipJudgment.Type,
  T
>;

/** Target accepted by record and collection membership operations. */
export type Target<T extends TaxonomicRecord = TaxonomicRecord> = TaxonName | T | TaxonSet<T>;

/** The record created when a caller supplies only a scientific name. */
const ScientificNameRecord = Schema.Struct({ scientificName: TaxonName });

type ScientificNameRecord = typeof ScientificNameRecord.Type;

/** The record type carried by the target. A bare name becomes a record with a scientificName field. */
export type RecordOfTarget<T extends Target> = T extends TaxonName
  ? ScientificNameRecord
  : T extends TaxonSet<never>
    ? never
    : T extends TaxonSet<infer R>
      ? R
      : T;

const batchRecordsSchema = Schema.NonEmptyArray(recordInputSchema);

const targetClarificationLabel = Schema.TemplateLiteral(["multipleTarget", Schema.Natural]);

const clarificationLabel = (index: number): typeof targetClarificationLabel.Type =>
  `multipleTarget${index}`;

const membershipLabel = Schema.Union([
  Schema.Literals(["member", "notMember", "mixed", "undetermined"]),
  targetClarificationLabel,
]);

type MembershipLabel = typeof membershipLabel.Type;

type MembershipCriteria = { [label in MembershipLabel]: string };

/** Question identifiers are local to a single decision request. */
export const questionIdSchema = Schema.TemplateLiteral(["record", Schema.Natural]);

type MembershipDecisions = {
  [id: typeof questionIdSchema.Type]: Decision.Classify<MembershipLabel>;
};

type PreparedMembershipTarget<T extends TaxonomicRecord = TaxonomicRecord> = {
  readonly input: typeof TaxonSetGraph.membershipTargetSchema.Encoded;
  readonly targetTaxa: readonly Taxon<T>[];
  readonly criteria: MembershipCriteria;
};

/** The validated answer shape shared by membership decisions and evidence. */
export const answerSchema = Schema.Struct({
  label: membershipLabel,
  probabilities: Schema.Record(membershipLabel, AcceptancePolicy.UnitInterval),
  confidence: Schema.optional(AcceptancePolicy.UnitInterval),
});

/** Model answer for one record in a membership batch. */
type MembershipAnswer = typeof answerSchema.Type;

/** Use the same batch-local question ID when asking, reading and reporting an answer. */
export const questionId = (index: number): typeof questionIdSchema.Type => `record${index}`;

const isTaxonSet = <T extends TaxonomicRecord>(target: T | TaxonSet<T>): target is TaxonSet<T> =>
  Schema.is(taxonSetSchema)(target);

/** Prepare a membership target and preserve its original taxon references. */
export const prepareTarget = Effect.fnUntraced(function* <T extends TaxonomicRecord>(
  target: Target<T>,
): Effect.fn.Return<PreparedMembershipTarget<T | ScientificNameRecord>, Errors.TaxonomyError> {
  if (!Predicate.isString(target) && !isTaxonSet(target)) {
    yield* Schema.encodeEffect(TaxonomicRecord)(target).pipe(
      Effect.mapError(Errors.InvalidInput.from),
    );
  }

  let expression: TaxonSet<T | ScientificNameRecord>;

  if (Predicate.isString(target)) {
    const scientificName = yield* Schema.decodeEffect(TaxonName)(target).pipe(
      Effect.mapError(Errors.InvalidInput.from),
    );

    const record = ScientificNameRecord.make({ scientificName });

    expression = new Taxon({ record });
  } else {
    expression = isTaxonSet(target) ? target : new Taxon({ record: target });
  }

  const compiled = yield* TaxonSetGraph.compile<"target", T | ScientificNameRecord>({
    target: expression,
  });

  const targetTaxa = compiled.taxa.target;

  const input = yield* Schema.encodeEffect(TaxonSetGraph.membershipTargetSchema)({
    nodes: compiled.nodes,
    ...compiled.roots,
  }).pipe(Effect.mapError(Errors.InvalidInput.from));

  const criteria: MembershipCriteria = {
    member: "Everything represented by the record belongs.",
    notMember: "Everything represented by the record is outside.",
    mixed: "The record jointly represents taxa inside and outside.",
    undetermined: "The available information is insufficient.",
  };

  for (const [index, taxon] of targetTaxa.entries()) {
    const nodeId = Option.fromUndefinedOr(compiled.nodeIds.get(taxon)).pipe(Option.getOrThrow);
    criteria[clarificationLabel(index)] =
      `Target taxon node ${nodeId} identifies multiple entities and needs clarification.`;
  }

  return { input, targetTaxa, criteria };
});

const makeMembershipBatchQuestion = Effect.fnUntraced(function* (
  records: typeof batchRecordsSchema.Type,
  prepared: PreparedMembershipTarget,
) {
  const encoded = yield* Schema.encodeEffect(batchRecordsSchema)(records).pipe(
    Effect.mapError(Errors.InvalidInput.from),
  );

  const decisions: MembershipDecisions = {};

  for (const [index, record] of encoded.entries()) {
    decisions[questionId(index)] = Decision.classify({
      instructions:
        "Classify all subjects described by this record against the complete target.\n" +
        `${TaxonSetGraph.instructions} Root is target.\n` +
        describeRecord(record),
      criteria: prepared.criteria,
    });
  }

  return Decision.make({
    input: Schema.toEncoded(TaxonSetGraph.membershipTargetSchema),
    decisions,
  });
});

type LeadingClarification<T extends TaxonomicRecord> = {
  readonly label: typeof targetClarificationLabel.Type;
  readonly target: Taxon<T>;
  readonly support: number;
  readonly runnerUpSupport: number;
};

/** Support for the four fixed choices and the two strongest clarification scores. */
export type Support<T extends TaxonomicRecord> = {
  readonly selectedLabel: MembershipLabel;
  readonly member: number;
  readonly notMember: number;
  readonly mixed: number;
  readonly undetermined: number;
  readonly maybeLeadingClarification: Option.Option<LeadingClarification<T>>;
};

/**
 * Read only the choices offered for this target. DecisionModel has validated each score.
 * A tie must keep the same score in both places so it cannot pass a zero margin.
 */
export const readSupport = <T extends TaxonomicRecord>(
  answer: MembershipAnswer,
  targetTaxa: readonly Taxon<T>[],
): Support<T> => {
  const maybeLeadingClarification = Array.reduce(
    targetTaxa,
    Option.none<LeadingClarification<T>>(),
    (maybeLeader, target, index) => {
      const label = clarificationLabel(index);
      const support = Struct.get(answer.probabilities, label);

      if (Option.isNone(maybeLeader)) {
        return support > 0
          ? Option.some({ label, target, support, runnerUpSupport: 0 })
          : maybeLeader;
      }

      const leader = maybeLeader.value;

      if (support > leader.support) {
        return Option.some({ label, target, support, runnerUpSupport: leader.support });
      }

      return support > leader.runnerUpSupport
        ? Option.some({ ...leader, runnerUpSupport: support })
        : maybeLeader;
    },
  );

  const { member, notMember, mixed, undetermined } = answer.probabilities;

  return {
    selectedLabel: answer.label,
    member,
    notMember,
    mixed,
    undetermined,
    maybeLeadingClarification,
  };
};

const isTargetClarificationLabel = Schema.is(targetClarificationLabel);

const interpretMembership = <T extends TaxonomicRecord>(
  support: Support<T>,
  policy: AcceptancePolicy.AcceptancePolicy,
): TaxonMembershipJudgment<T> => {
  const { member, notMember, mixed, undetermined, maybeLeadingClarification } = support;

  const unresolvedSupport = Option.isSome(maybeLeadingClarification)
    ? Math.max(undetermined, maybeLeadingClarification.value.support)
    : undetermined;

  const judgments = TaxonMembershipJudgment.cases;

  return Match.value(support.selectedLabel).pipe(
    Match.when("member", () => {
      const competitor = Math.max(notMember, mixed, unresolvedSupport);

      return AcceptancePolicy.accepts(member, competitor, policy)
        ? judgments.Member.make({})
        : judgments.Undetermined.make({});
    }),
    Match.when("notMember", () => {
      const competitor = Math.max(member, mixed, unresolvedSupport);

      return AcceptancePolicy.accepts(notMember, competitor, policy)
        ? judgments.NotMember.make({})
        : judgments.Undetermined.make({});
    }),
    Match.when("mixed", () => {
      const competitor = Math.max(member, notMember, unresolvedSupport);

      return AcceptancePolicy.accepts(mixed, competitor, policy)
        ? judgments.MixedMembership.make({})
        : judgments.Undetermined.make({});
    }),
    Match.when("undetermined", () => judgments.Undetermined.make({})),
    Match.when(isTargetClarificationLabel, (label) => {
      // A record judgment may reject the selected answer, never substitute the leader.
      if (
        Option.isNone(maybeLeadingClarification) ||
        maybeLeadingClarification.value.label !== label
      ) {
        return judgments.Undetermined.make({});
      }

      const { target, support: leadingSupport, runnerUpSupport } = maybeLeadingClarification.value;
      const competitor = Math.max(member, notMember, mixed, undetermined, runnerUpSupport);

      if (!AcceptancePolicy.accepts(leadingSupport, competitor, policy)) {
        return judgments.Undetermined.make({});
      }

      const judgment = judgments.MultipleTaxaInTarget.make({ target });

      return { ...judgment, target };
    }),
    Match.exhaustive,
  );
};

/** Keep the validated response with the records and corresponding answers in input order. */
type AnsweredMembershipBatch<R extends RecordInput> = {
  readonly records: Array.NonEmptyReadonlyArray<R>;
  readonly answers: Array.NonEmptyReadonlyArray<MembershipAnswer>;
  readonly response: DecisionModel.DecideResponse<MembershipDecisions>;
};

/** Send one membership batch and pair the response with its answers in record order. */
export const decideBatch = Effect.fnUntraced(function* <R extends RecordInput>(
  records: Array.NonEmptyReadonlyArray<R>,
  prepared: PreparedMembershipTarget,
  hints: ReadonlyArray<TaxonomyHint>,
): Effect.fn.Return<AnsweredMembershipBatch<R>, Errors.TaxonomyError, DecisionModel.DecisionModel> {
  const definition = yield* makeMembershipBatchQuestion(records, prepared);

  const input = Array.match(hints, {
    onEmpty: () => prepared.input,
    onNonEmpty: (nonempty) =>
      Struct.assign(prepared.input, {
        hints: nonempty,
        instructions: "Use the supplied taxonomic hints as background.",
      }),
  });

  const response = yield* DecisionModel.decide(definition, { input });

  // DecisionModel.decide requires an answer for every question in the definition.
  const answers = Array.map(records, (_record, index) =>
    Struct.get(response.answers, questionId(index)),
  );

  return { records, answers, response };
});

/**
 * Run batches with the requested concurrency and collect results in input order.
 * Project each response first so partitions need not retain model answers.
 */
export const scan = Effect.fnUntraced(function* <R extends RecordInput, B>(
  records: readonly R[],
  target: Target,
  options: CollectionOptions,
  project: (
    batch: AnsweredMembershipBatch<R>,
    interpretAnswer: (answer: MembershipAnswer) => TaxonMembershipJudgment,
    batchIndex: number,
  ) => B,
): Effect.fn.Return<
  {
    readonly batches: readonly Array.NonEmptyReadonlyArray<R>[];
    readonly targetTaxa: readonly Taxon[];
    readonly results: readonly B[];
  },
  Errors.TaxonomyError,
  DecisionModel.DecisionModel
> {
  const hints = yield* TaxonomyHints.snapshot(options.hints);
  const execution = options.execution ?? defaultCollectionExecution;

  const batches = Array.fromIterable(
    Iterable.filter(Iterable.chunksOf(records, execution.batchSize), Array.isArrayNonEmpty),
  );

  const prepared = yield* prepareTarget(target);
  const policy = options.policy ?? AcceptancePolicy.defaultPolicy;

  const interpretAnswer = (answer: MembershipAnswer) => {
    const support = readSupport(answer, prepared.targetTaxa);

    return interpretMembership(support, policy);
  };

  const results = yield* Effect.forEach(
    batches,
    (batch, index) =>
      decideBatch(batch, prepared, hints).pipe(
        Effect.map((answered) => project(answered, interpretAnswer, index)),
      ),
    { concurrency: execution.concurrency },
  );

  return { batches, targetTaxa: prepared.targetTaxa, results };
});

/**
 * Ask whether every subject described by a record belongs to the complete target.
 * Member reports that all subjects belong; NotMember reports that all subjects lie outside.
 * MixedMembership reports at least one subject inside and at least one outside the target.
 * A literal Empty target returns NotMember directly; other targets use one classification.
 *
 * @category membership
 * @since 0.1.0
 * @example
 * import { RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";
 * export const membership = Taxonomy.recordBelongsTo(RecordLabel.make("Quercus robur specimen"), TaxonName.make("Quercus"));
 */
export function recordBelongsTo<T extends TaxonomicRecord>(
  record: RecordInput,
  target: T | TaxonSet<T>,
  options?: JudgmentOptions,
): Effect.Effect<TaxonMembershipJudgment<T>, Errors.TaxonomyError, DecisionModel.DecisionModel>;

export function recordBelongsTo(
  record: RecordInput,
  target: TaxonName,
  options?: JudgmentOptions,
): Effect.Effect<
  TaxonMembershipJudgment<ScientificNameRecord>,
  Errors.TaxonomyError,
  DecisionModel.DecisionModel
>;

export function recordBelongsTo<T extends TaxonomicRecord = TaxonomicRecord>(
  record: RecordInput,
  target: Target<T>,
  options?: JudgmentOptions,
): Effect.Effect<
  TaxonMembershipJudgment<T | ScientificNameRecord>,
  Errors.TaxonomyError,
  DecisionModel.DecisionModel
>;

export function recordBelongsTo(
  record: RecordInput,
  target: Target,
  options?: JudgmentOptions,
): Effect.Effect<TaxonMembershipJudgment, Errors.TaxonomyError, DecisionModel.DecisionModel> {
  return recordBelongsToEffect(record, target, options);
}

const recordBelongsToEffect = Effect.fn("Taxonomy.recordBelongsTo")(function* <
  T extends TaxonomicRecord,
>(record: RecordInput, target: Target<T>, options: JudgmentOptions = {}) {
  if (taxonSetSchema.guards.Empty(target)) {
    return TaxonMembershipJudgment.cases.NotMember.make({});
  }

  const hints = yield* TaxonomyHints.snapshot(options.hints);
  const prepared = yield* prepareTarget(target);
  const { answers } = yield* decideBatch([record], prepared, hints);

  const support = readSupport(Array.headNonEmpty(answers), prepared.targetTaxa);

  return interpretMembership(support, options.policy ?? AcceptancePolicy.defaultPolicy);
});
