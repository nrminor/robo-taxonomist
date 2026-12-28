import * as Decision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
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
  type JudgmentOptions,
} from "../schemas.ts";
import * as TaxonSetGraph from "../TaxonSetGraph.ts";
import * as TaxonomyHints from "../TaxonomyHints.ts";
import { describeRecord, recordInputSchema, type RecordInput } from "./RecordInput.ts";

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
export type MembershipTarget<T extends TaxonomicRecord = TaxonomicRecord> =
  | TaxonName
  | T
  | TaxonSet<T>;

type Named = { readonly scientificName: TaxonName };

const batchRecordsSchema = Schema.NonEmptyArray(recordInputSchema);

const targetClarificationLabel = Schema.TemplateLiteral(["multipleTarget", Schema.Natural]);

const membershipLabel = Schema.Union([
  Schema.Literals(["member", "notMember", "mixed", "undetermined"]),
  targetClarificationLabel,
]);

type MembershipLabel = typeof membershipLabel.Type;

type MembershipCriteria = { [label in MembershipLabel]: string };

const questionId = Schema.TemplateLiteral(["record", Schema.Natural]);

type MembershipDecisions = { [id: typeof questionId.Type]: Decision.Classify<MembershipLabel> };

type PreparedMembershipTarget<T extends TaxonomicRecord = TaxonomicRecord> = {
  readonly input: typeof TaxonSetGraph.membershipTargetSchema.Encoded;
  readonly targetTaxa: readonly Taxon<T>[];
  readonly criteria: MembershipCriteria;
};

const membershipAnswer = Schema.Struct({
  label: membershipLabel,
  probabilities: Schema.Record(membershipLabel, AcceptancePolicy.UnitInterval),
  confidence: Schema.optional(AcceptancePolicy.UnitInterval),
});

/** Model answer for one record in a membership batch. */
export type MembershipAnswer = typeof membershipAnswer.Type;

/**
 * Distinguish a model answer from a judgment about a literal empty target.
 * In a result from assessMembership, callIndex is the zero-based index into result.calls.
 * The questionId identifies the question within that call, not across calls.
 * The schema checks the answer shape and score bounds. DecisionModel also checks
 * the selected label and probability distribution against the offered choices.
 *
 * @category schemas
 * @since 0.9.0
 */
export const MembershipEvidence = Schema.TaggedUnion({
  Model: {
    callIndex: Schema.Natural,
    questionId,
    answer: membershipAnswer,
  },
  EmptyTarget: {},
});

/**
 * The evidence for one membership judgment.
 * @category models
 * @since 0.9.0
 */
export type MembershipEvidence = typeof MembershipEvidence.Type;

/** Use the same batch-local question ID when asking, reading and reporting an answer. */
export const membershipQuestionId = (index: number): typeof questionId.Type => `record${index}`;

const isTaxonSet = <T extends TaxonomicRecord>(target: T | TaxonSet<T>): target is TaxonSet<T> =>
  Schema.is(taxonSetSchema)(target);

/** Prepare a membership target and preserve its original taxon references. */
export const prepareMembershipTarget = Effect.fnUntraced(function* <T extends TaxonomicRecord>(
  target: MembershipTarget<T>,
): Effect.fn.Return<PreparedMembershipTarget<T | Named>, Errors.TaxonomyError> {
  if (!Predicate.isString(target) && !isTaxonSet(target)) {
    yield* Schema.encodeEffect(TaxonomicRecord)(target).pipe(
      Effect.mapError(Errors.InvalidInput.from),
    );
  }

  let expression: TaxonSet<T | Named>;

  if (Predicate.isString(target)) {
    const scientificName = yield* Schema.decodeEffect(TaxonName)(target).pipe(
      Effect.mapError(Errors.InvalidInput.from),
    );

    expression = new Taxon({ record: { scientificName } });
  } else {
    expression = isTaxonSet(target) ? target : new Taxon({ record: target });
  }

  const compiled = yield* TaxonSetGraph.compile<"target", T | Named>({ target: expression });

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
    criteria[`multipleTarget${index}`] =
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
    decisions[membershipQuestionId(index)] = Decision.classify({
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

const isTargetClarificationLabel = Schema.is(targetClarificationLabel);

/** Interpret a membership answer under the selected acceptance policy. */
export const interpretMembership = <T extends TaxonomicRecord>(
  answer: MembershipAnswer,
  targetTaxa: readonly Taxon<T>[],
  policy: AcceptancePolicy.AcceptancePolicy,
): TaxonMembershipJudgment<T> => {
  const clarificationCompetitorSupport = Array.reduce(targetTaxa, 0, (highest, _taxon, index) => {
    const label = `multipleTarget${index}` as const;

    if (label === answer.label) return highest;
    const support = Struct.get(answer.probabilities, label);

    return Math.max(highest, support);
  });

  return Match.value(answer).pipe(
    Match.when({ label: "member" }, ({ probabilities: p }) => {
      const support = p.member;

      const competitorSupport = Math.max(
        p.notMember,
        p.mixed,
        p.undetermined,
        clarificationCompetitorSupport,
      );

      const accepted = AcceptancePolicy.accepts(support, competitorSupport, policy);

      return accepted
        ? TaxonMembershipJudgment.cases.Member.make({})
        : TaxonMembershipJudgment.cases.Undetermined.make({});
    }),
    Match.when({ label: "notMember" }, ({ probabilities: p }) => {
      const support = p.notMember;

      const competitorSupport = Math.max(
        p.member,
        p.mixed,
        p.undetermined,
        clarificationCompetitorSupport,
      );

      const accepted = AcceptancePolicy.accepts(support, competitorSupport, policy);

      return accepted
        ? TaxonMembershipJudgment.cases.NotMember.make({})
        : TaxonMembershipJudgment.cases.Undetermined.make({});
    }),
    Match.when({ label: "mixed" }, ({ probabilities: p }) => {
      const support = p.mixed;

      const competitorSupport = Math.max(
        p.member,
        p.notMember,
        p.undetermined,
        clarificationCompetitorSupport,
      );

      const accepted = AcceptancePolicy.accepts(support, competitorSupport, policy);

      return accepted
        ? TaxonMembershipJudgment.cases.MixedMembership.make({})
        : TaxonMembershipJudgment.cases.Undetermined.make({});
    }),
    Match.when({ label: "undetermined" }, () =>
      TaxonMembershipJudgment.cases.Undetermined.make({}),
    ),
    Match.when({ label: isTargetClarificationLabel }, ({ label, probabilities: p }) => {
      const support = Struct.get(p, label);

      const competitorSupport = Math.max(
        p.member,
        p.notMember,
        p.mixed,
        p.undetermined,
        clarificationCompetitorSupport,
      );

      const accepted = AcceptancePolicy.accepts(support, competitorSupport, policy);

      if (!accepted) return TaxonMembershipJudgment.cases.Undetermined.make({});

      const target = Array.findFirst(
        targetTaxa,
        (_taxon, index) => label === `multipleTarget${index}`,
      ).pipe(Option.getOrThrow);

      const judgment = TaxonMembershipJudgment.cases.MultipleTaxaInTarget.make({ target });

      return { ...judgment, target };
    }),
    Match.exhaustive,
  );
};

/** Keep the validated response with the records and corresponding answers in input order. */
export type MembershipBatch<R extends RecordInput> = {
  readonly records: Array.NonEmptyReadonlyArray<R>;
  readonly answers: Array.NonEmptyReadonlyArray<MembershipAnswer>;
  readonly response: DecisionModel.DecideResponse<MembershipDecisions>;
};

/** Send one membership batch and pair the response with its answers in record order. */
export const decideMembershipBatch = Effect.fnUntraced(function* <R extends RecordInput>(
  records: Array.NonEmptyReadonlyArray<R>,
  prepared: PreparedMembershipTarget,
  hints: ReadonlyArray<TaxonomyHint>,
): Effect.fn.Return<MembershipBatch<R>, Errors.TaxonomyError, DecisionModel.DecisionModel> {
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
    Struct.get(response.answers, membershipQuestionId(index)),
  );

  return { records, answers, response };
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
): Effect.Effect<TaxonMembershipJudgment<Named>, Errors.TaxonomyError, DecisionModel.DecisionModel>;

export function recordBelongsTo<T extends TaxonomicRecord = TaxonomicRecord>(
  record: RecordInput,
  target: MembershipTarget<T>,
  options?: JudgmentOptions,
): Effect.Effect<
  TaxonMembershipJudgment<T | Named>,
  Errors.TaxonomyError,
  DecisionModel.DecisionModel
>;

export function recordBelongsTo(
  record: RecordInput,
  target: MembershipTarget,
  options?: JudgmentOptions,
): Effect.Effect<TaxonMembershipJudgment, Errors.TaxonomyError, DecisionModel.DecisionModel> {
  return recordBelongsToEffect(record, target, options);
}

const recordBelongsToEffect = Effect.fn("Taxonomy.recordBelongsTo")(function* <
  T extends TaxonomicRecord,
>(record: RecordInput, target: MembershipTarget<T>, options: JudgmentOptions = {}) {
  if (taxonSetSchema.guards.Empty(target)) return TaxonMembershipJudgment.cases.NotMember.make({});
  const hints = yield* TaxonomyHints.snapshot(options.hints);
  const prepared = yield* prepareMembershipTarget(target);
  const { answers } = yield* decideMembershipBatch([record], prepared, hints);

  return interpretMembership(
    Array.headNonEmpty(answers),
    prepared.targetTaxa,
    options.policy ?? AcceptancePolicy.defaultPolicy,
  );
});
