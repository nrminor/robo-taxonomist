import type * as DecisionModel from "effect/ai/DecisionModel";
import type * as Response from "effect/ai/Response";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Errors from "../errors.ts";
import {
  taxonSetSchema,
  type CollectionOptions,
  type Taxon,
  type TaxonomicRecord,
} from "../schemas.ts";
import * as Membership from "./Membership.ts";
import type { RecordInput } from "./RecordInput.ts";

/**
 * Distinguish a model answer from a judgment about a literal empty target.
 * In a result from assessMembership, callIndex is the zero-based index into result.calls.
 * The questionId identifies the question within that call, not across calls.
 * The schema checks the answer shape and score bounds. DecisionModel also checks
 * the selected label and probability distribution against the offered choices.
 * Scores reflect any normalization by DecisionModel, not the raw provider output.
 *
 * @category schemas
 * @since 0.9.0
 */
export const MembershipEvidence = Schema.TaggedUnion({
  Model: {
    callIndex: Schema.Natural,
    questionId: Membership.questionIdSchema,
    answer: Membership.answerSchema,
  },
  EmptyTarget: {},
});

/**
 * The evidence for one membership judgment.
 * @category models
 * @since 0.9.0
 */
export type MembershipEvidence = typeof MembershipEvidence.Type;

/**
 * Usage and provider details shared by all questions in one successful call.
 * Missing response and model IDs are None. Unreported metadata defaults to {}.
 *
 * @category models
 * @since 0.9.0
 */
export type ModelCall = {
  readonly usage: DecisionModel.DecisionUsage;
  readonly maybeResponseId: Option.Option<string>;
  readonly maybeModelId: Option.Option<string>;
  readonly metadata: Response.ProviderMetadata;
};

/**
 * Keep one original record with its judgment and evidence. An Undetermined
 * judgment can mean the model chose undetermined or the policy rejected its choice.
 * Inspect the Model answer to tell these cases apart.
 *
 * @category models
 * @since 0.9.0
 */
export type MembershipAssessment<
  R extends RecordInput,
  T extends TaxonomicRecord = TaxonomicRecord,
> = {
  readonly record: R;
  readonly judgment: Membership.TaxonMembershipJudgment<T>;
  readonly evidence: MembershipEvidence;
};

/**
 * The supplied target, one assessment per input occurrence, and calls in input
 * batch order. Count usage once per call, not once per assessment.
 *
 * A label such as multipleTarget1 refers to targetTaxa[1], even if the policy
 * rejected that answer. Shared taxon nodes appear once and retain their identity.
 * Names and records are wrapped in a taxon node. With no calls, targetTaxa is empty.
 *
 * @category models
 * @since 0.9.0
 */
export type MembershipResult<
  R extends RecordInput,
  Target extends Membership.Target = Membership.Target,
> = {
  readonly target: Target;
  readonly targetTaxa: readonly Taxon<Membership.RecordOfTarget<Target>>[];
  readonly records: readonly MembershipAssessment<R, Membership.RecordOfTarget<Target>>[];
  readonly calls: readonly ModelCall[];
};

/**
 * Assess each record against the complete target using the same policy as recordBelongsTo.
 * Results preserve original records, repeats and input order, even for concurrent batches.
 * A failed batch fails the whole operation. Empty input returns no assessments or calls.
 * A literal empty target yields NotMember with EmptyTarget evidence for every record
 * without a model call.
 *
 * @category collections
 * @since 0.9.0
 * @example
 * import { Array, Effect } from "effect";
 * import * as Robo from "robo-taxonomist";
 * const records = [{ scientificName: Robo.TaxonName.make("Quercus robur"), sampleId: "A17" }];
 * export const samples = Effect.gen(function* () {
 *   const result = yield* Robo.Taxonomy.assessMembership(records, Robo.TaxonName.make("Quercus"));
 *   return Array.map(result.records, ({ record, judgment, evidence }) => ({
 *     sampleId: record.sampleId,
 *     judgment,
 *     answer: Robo.MembershipEvidence.match(evidence, {
 *       Model: ({ answer }) => answer.label,
 *       EmptyTarget: () => "No model call",
 *     }),
 *   }));
 * });
 */
export function assessMembership<R extends RecordInput, Target extends Membership.Target>(
  records: readonly R[],
  target: Target,
  options?: CollectionOptions,
): Effect.Effect<MembershipResult<R, Target>, Errors.TaxonomyError, DecisionModel.DecisionModel>;

export function assessMembership<R extends RecordInput>(
  records: readonly R[],
  target: Membership.Target,
  options?: CollectionOptions,
): Effect.Effect<MembershipResult<R>, Errors.TaxonomyError, DecisionModel.DecisionModel> {
  return assessMembershipEffect(records, target, options);
}

const assessMembershipEffect = Effect.fn("Taxonomy.assessMembership")(function* <
  R extends RecordInput,
>(records: readonly R[], target: Membership.Target, options: CollectionOptions = {}) {
  if (Array.isReadonlyArrayEmpty(records)) {
    return { target, targetTaxa: [], records: [], calls: [] };
  }

  if (taxonSetSchema.guards.Empty(target)) {
    const assessments = Array.map(records, (record) => ({
      record,
      judgment: Membership.TaxonMembershipJudgment.cases.NotMember.make({}),
      evidence: MembershipEvidence.cases.EmptyTarget.make({}),
    }));

    return { target, targetTaxa: [], records: assessments, calls: [] };
  }

  const { targetTaxa, results } = yield* Membership.scan(
    records,
    target,
    options,
    ({ records, answers, response }, interpretAnswer, callIndex) => {
      const call: ModelCall = {
        usage: response.usage,
        maybeResponseId: Option.fromUndefinedOr(response.id),
        maybeModelId: Option.fromUndefinedOr(response.modelId),
        metadata: response.metadata ?? {},
      };

      const assessments = Array.map(answers, (answer, index) => ({
        record: Array.getUnsafe(records, index),
        judgment: interpretAnswer(answer),
        evidence: MembershipEvidence.cases.Model.make({
          callIndex,
          questionId: Membership.questionId(index),
          answer,
        }),
      }));

      return { assessments, call };
    },
  );

  return {
    target,
    targetTaxa,
    records: Array.flatMap(results, (batch) => batch.assessments),
    calls: Array.map(results, (batch) => batch.call),
  };
});
