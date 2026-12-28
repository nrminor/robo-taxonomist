import assert from "node:assert/strict";
import { Array, Effect, Layer, Option, Schema } from "effect";
import { DecisionModel } from "effect/ai";
import * as RoboTaxonomist from "robo-taxonomist";
import {
  Errors,
  MembershipEvidence,
  TaxonIdentityJudgment,
  TaxonMatchJudgment,
  TaxonId,
  TaxonName,
  TaxonSet,
  Taxonomy,
} from "robo-taxonomist";

const oaks = TaxonSet.of(TaxonName.make("Quercus"));

assert.equal(TaxonSet.union(oaks, oaks)._tag, "Union");

assert.equal(Taxonomy.TaxonIdentityJudgment, TaxonIdentityJudgment);

assert.equal(Taxonomy.TaxonMatchJudgment, TaxonMatchJudgment);

assert.equal(Taxonomy.MembershipEvidence, MembershipEvidence);

const decodeIdentityJson = Schema.decodeSync(Schema.fromJsonString(TaxonIdentityJudgment));

assert.deepEqual(
  decodeIdentityJson('{"_tag":"MultipleTaxa","side":"left"}'),
  TaxonIdentityJudgment.cases.MultipleTaxa.make({ side: "left" }),
);

const assignment = {
  scientificName: TaxonName.make("Quercus robur"),
  taxonId: TaxonId.make({ taxonomy: "ncbi", id: "58334" }),
  assignmentId: "oak-species",
};

const species = TaxonSet.of(assignment);

const panel = TaxonSet.unionAll([oaks, species]);

const record = { scientificName: TaxonName.make("Quercus robur"), abundance: 8 };

const ClassifyAnswer = Schema.TaggedStruct("Classify", {
  label: Schema.String,
  probabilities: Schema.Record(Schema.String, Schema.Finite),
});

const model = Layer.effect(
  DecisionModel.DecisionModel,
  DecisionModel.make({
    decide: () =>
      Effect.succeed({
        answers: {
          r0t0: ClassifyAnswer.make({
            label: "withinTaxon",
            probabilities: {
              sameTaxon: 0.01,
              withinTaxon: 0.95,
              noMatch: 0.02,
              undetermined: 0.02,
            },
          }),
          r0t1: ClassifyAnswer.make({
            label: "sameTaxon",
            probabilities: {
              sameTaxon: 0.94,
              withinTaxon: 0.01,
              noMatch: 0.02,
              undetermined: 0.03,
            },
          }),
        },
        usage: { inputTokens: 10, outputTokens: 20 },
      }),
  }),
);

const classified = await Effect.runPromise(
  Taxonomy.classifyRecords([record], panel).pipe(Effect.provide(model)),
);

const assessed = await Effect.runPromise(
  Taxonomy.assessMembership([record], TaxonSet.empty()).pipe(Effect.provide(model)),
);

const assessment = Array.head(assessed.records).pipe(Option.getOrThrow);

assert.equal(assessment.record, record);

assert.deepEqual(assessed.targetTaxa, []);

assert(MembershipEvidence.guards.EmptyTarget(assessment.evidence));

assert(Taxonomy.TaxonMembershipJudgment.guards.NotMember(assessment.judgment));

assert.deepEqual(assessed.calls, []);

const invalid = await Effect.runPromise(
  Taxonomy.sameTaxon({ taxonId: { taxonomy: "ncbi", id: "" } }, TaxonName.make("Quercus")).pipe(
    Effect.flip,
    Effect.provide(model),
  ),
);

assert.equal(Schema.is(Errors.TaxonomyError)(invalid), true);

assert.equal(invalid._tag, "InvalidInput");

assert.equal(Schema.isSchemaError(invalid.cause), true);

assert.equal(classified.panel, panel);

const row = Array.head(classified.records).pipe(Option.getOrThrow);

const firstTaxon = Array.head(row.taxa).pipe(Option.getOrThrow);

const firstRanked = Array.head(row.ranking).pipe(Option.getOrThrow);

const secondRanked = Array.get(row.ranking, 1).pipe(Option.getOrThrow);

assert.equal(row.record, record);

assert.equal(firstTaxon.taxon, oaks);

assert.equal(secondRanked.taxon, species);

assert.equal(species.record, assignment);

assert.equal(secondRanked.taxon.record.assignmentId, "oak-species");

const StoredRecord = Schema.Struct({
  scientificName: TaxonName,
  abundance: Schema.NumberFromString,
});

const StoredTarget = Schema.Struct({
  scientificName: TaxonName,
  taxonId: TaxonId,
  assignmentId: Schema.String,
});

const StoredMatch = Taxonomy.TaxonMatch(StoredRecord, StoredTarget);

const MatchJson = Schema.fromJsonString(Schema.toCodecJson(StoredMatch));

const saved = Effect.runSync(Schema.encodeUnknownEffect(MatchJson)(secondRanked));

const loaded = Schema.decodeSync(MatchJson)(saved);

assert.equal(Schema.encodeSync(StoredMatch)(loaded).record.abundance, "8");

assert.deepEqual(loaded.record, record);

assert.deepEqual(loaded.taxon.record, assignment);

assert.deepEqual(loaded.judgment, TaxonMatchJudgment.cases.SameTaxon.make({ support: 0.94 }));

assert.equal(loaded.answer.label, "sameTaxon");

assert.deepEqual(loaded.answer.probabilities, {
  sameTaxon: 0.94,
  withinTaxon: 0.01,
  noMatch: 0.02,
  undetermined: 0.03,
});

assert.equal(Object.hasOwn(loaded.answer, "confidence"), false);

assert.equal(TaxonSet.of(loaded.taxon.record).record, loaded.taxon.record);

assert.throws(() =>
  Schema.encodeUnknownSync(MatchJson)({
    record: secondRanked.record,
    taxon: secondRanked.taxon,
    judgment: secondRanked.judgment,
    answer: { ...secondRanked.answer, confidence: undefined },
  }),
);

assert.deepEqual(
  row.ranking.map((match) => Schema.decodeUnknownSync(TaxonMatchJudgment)(match.judgment)),
  [
    TaxonMatchJudgment.cases.WithinTaxon.make({ support: 0.95 }),
    TaxonMatchJudgment.cases.SameTaxon.make({ support: 0.94 }),
  ],
);

assert.equal("support" in firstRanked, false);

assert.equal(
  firstRanked.pipe((match) => match.record.abundance),
  8,
);

assert.equal(classified.usage.length, 1);

assert.equal("TaxonMatch" in RoboTaxonomist, false);

assert.equal("Support" in RoboTaxonomist, false);

assert.equal("UnitInterval" in RoboTaxonomist, false);
