import assert from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import {
  Array,
  Cause,
  Data,
  Deferred,
  Effect,
  Exit,
  Fiber,
  HashMap,
  Layer,
  Option,
  Predicate,
  Record,
  Schema,
} from "effect";
import { AiError, Decision, DecisionModel } from "effect/ai";
import {
  CollectionExecution,
  CollectionMembershipJudgment,
  AcceptancePolicy,
  Errors,
  MembershipEvidence,
  RecordLabel,
  TaxonomicRecord,
  TaxonName,
  Taxonomy,
  TaxonomyHint,
  TaxonSet,
  TaxonMembershipJudgment,
} from "../src/index.ts";
import * as TestJson from "./Json.ts";

const namedTargetNode = Schema.TaggedStruct("Taxon", {
  record: Schema.Struct({ scientificName: Schema.String }),
});

const namedTargetState = Schema.Struct({
  nodes: Schema.Tuple([namedTargetNode]),
  target: Schema.Literal(0),
});

const namedTargetWire = (scientificName: string) =>
  namedTargetState.make({
    nodes: [namedTargetNode.make({ record: { scientificName } })],
    target: 0,
  });

const firstClassificationQuestion = (decisions: Readonly<Record<string, Decision.Any>>) => {
  const question = Record.get(decisions, "record0").pipe(Option.getOrThrow);

  if (!Predicate.isTagged(question, "Classify")) throw new Error("Expected classification");

  return question;
};

// Supplied answers exercise collection behavior, not biological accuracy.
it.effect(
  "partitions original occurrences into five ordered buckets and retains caller fields",
  () => {
    const member = { scientificName: TaxonName.make("A"), sampleId: "member" };
    const laterMember = { scientificName: TaxonName.make("D"), sampleId: "later member" };
    const outside = { scientificName: TaxonName.make("B"), sampleId: "outside" };
    const mixed = { scientificName: TaxonName.make("A and B"), sampleId: "mixed" };

    const unresolved = {
      ...TaxonomicRecord.make({ scientificName: TaxonName.make("?") }),
      sampleId: "unresolved",
    };

    const diagnosed = { scientificName: TaxonName.make("C"), sampleId: "diagnosed" };
    const target = TaxonName.make("A and C");
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          calls++;
          expect(state).toEqual(namedTargetWire(target));
          expect(Record.keys(decisions)).toEqual([
            "record0",
            "record1",
            "record2",
            "record3",
            "record4",
            "record5",
            "record6",
          ]);

          return Effect.succeed({
            answers: {
              record0: membershipAnswer("member"),
              record1: membershipAnswer("notMember"),
              record2: membershipAnswer("mixed"),
              record3: membershipAnswer("undetermined"),
              record4: membershipAnswer("multipleTarget0"),
              record5: membershipAnswer("notMember"),
              record6: membershipAnswer("member"),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const partition = yield* Taxonomy.partitionRecordsByMembership(
        [member, outside, mixed, unresolved, diagnosed, member, laterMember],
        target,
      );

      const firstMember = Array.head(partition.Member).pipe(Option.getOrThrow);
      const secondMember = Array.get(partition.Member, 1).pipe(Option.getOrThrow);
      const firstNonMember = Array.head(partition.NotMember).pipe(Option.getOrThrow);
      const secondNonMember = Array.get(partition.NotMember, 1).pipe(Option.getOrThrow);
      const mixedRecord = Array.head(partition.MixedMembership).pipe(Option.getOrThrow);
      const unresolvedRecord = Array.head(partition.Undetermined).pipe(Option.getOrThrow);
      const diagnosis = Array.head(partition.MultipleTaxaInTarget).pipe(Option.getOrThrow);
      expect(partition.Member).toEqual([member, laterMember]);
      expect(firstMember).toBe(member);
      expect(secondMember).toBe(laterMember);
      expect(partition.NotMember).toEqual([outside, member]);
      expect(firstNonMember).toBe(outside);
      expect(secondNonMember).toBe(member);
      expect(partition.MixedMembership).toEqual([mixed]);
      expect(mixedRecord).toBe(mixed);
      expect(partition.Undetermined).toEqual([unresolved]);
      expect(unresolvedRecord).toBe(unresolved);
      expect(partition.MultipleTaxaInTarget).toEqual([
        { record: diagnosed, target: TaxonSet.of(target) },
      ]);
      expect(diagnosis.record).toBe(diagnosed);
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("keeps overlapping genus/family groups and repeated targets in supplied order", () => {
  const record = { scientificName: TaxonName.make("Quercus robur"), sampleId: "A17" };
  const genus = TaxonName.make("Quercus");
  const family = TaxonName.make("Fagaceae");
  const seen: string[] = [];

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state }) => {
        const {
          nodes: [node],
        } = Schema.decodeUnknownSync(namedTargetState)(state);

        seen.push(node.record.scientificName);

        return Effect.succeed(response(["member"]));
      },
    }),
  );

  return Effect.gen(function* () {
    const grouped = yield* Taxonomy.groupRecordsByTaxa([record], [genus, family, genus]);
    expect(Array.map(grouped.groups, (group) => group.target)).toEqual([genus, family, genus]);
    expect(seen).toEqual([genus, family, genus]);
    expect(
      grouped.pipe((value) =>
        Array.map(value.groups, (group) =>
          group.partition.pipe(
            (partition) => Array.head(partition.Member).pipe(Option.getOrThrow).sampleId,
          ),
        ),
      ),
    ).toEqual(["A17", "A17", "A17"]);

    for (const group of grouped.groups) {
      const member = Array.head(group.partition.Member).pipe(Option.getOrThrow);
      expect(member).toBe(record);
    }

    const firstGroup = Array.head(grouped.groups).pipe(Option.getOrThrow);
    const repeatedGroup = Array.get(grouped.groups, 2).pipe(Option.getOrThrow);
    expect(firstGroup.partition).not.toBe(repeatedGroup.partition);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "quantifies whole records in windows, remembering uncertainty and stopping at the first terminal",
  () => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.succeed({
            answers: {
              record0: membershipAnswer("undetermined"),
              record1: membershipAnswer("mixed"),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const records = [
        RecordLabel.make("uncertain"),
        RecordLabel.make("mixed"),
        RecordLabel.make("unrequested"),
      ];

      const membership = yield* Taxonomy.allRecordsBelongTo(records, TaxonName.make("A"), {
        execution: CollectionExecution.make({ batchSize: 2, concurrency: 1 }),
      });

      expect(membership).toEqual(CollectionMembershipJudgment.cases.No.make({ quantifier: "all" }));
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

const ProviderAnswers = Data.taggedEnum<DecisionModel.ProviderClassifyAnswer>();

const membershipAnswer = (label: string): DecisionModel.ProviderClassifyAnswer =>
  ProviderAnswers.Classify({
    label,
    probabilities: {
      member: 0,
      notMember: 0,
      mixed: 0,
      undetermined: 0,
      multipleTarget0: 0,
      [label]: 1,
    },
  });

const response = (labels: readonly string[]): DecisionModel.ProviderResponse => {
  const answersById = Array.reduce(
    labels,
    HashMap.empty<string, DecisionModel.ProviderAnswer>(),
    (answers, label, index) => {
      const answer = membershipAnswer(label);

      return HashMap.set(answers, `record${index}`, answer);
    },
  );

  const answers: { [questionId: string]: DecisionModel.ProviderAnswer } = {};

  HashMap.forEach(answersById, (answer, questionId) => {
    answers[questionId] = answer;
  });

  return { answers, usage: { inputTokens: undefined, outputTokens: undefined } };
};

it.effect("associates reverse-inserted provider answers with their record IDs", () => {
  const answers = {
    record1: membershipAnswer("notMember"),
    record0: membershipAnswer("member"),
  };

  const providerResponse: DecisionModel.ProviderResponse = {
    answers,
    usage: { inputTokens: undefined, outputTokens: undefined },
  };

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({ decide: () => Effect.succeed(providerResponse) }),
  );

  return Effect.gen(function* () {
    const first = RecordLabel.make("first");
    const second = RecordLabel.make("second");
    const target = TaxonName.make("target");
    const partition = yield* Taxonomy.partitionRecordsByMembership([first, second], target);

    expect(partition.Member).toEqual([first]);
    expect(partition.NotMember).toEqual([second]);
  }).pipe(Effect.provide(layer));
});

it.effect("assesses each occurrence and keeps rejected answers distinct from uncertainty", () => {
  const first = { label: RecordLabel.make("same"), sampleId: "private A" };
  const second = { label: first.label, sampleId: "private B" };
  const input = [first, second, first, second, first];
  const policy = AcceptancePolicy.make({ minimumSupport: 0.65, minimumMargin: 0.4 });
  const hints = [TaxonomyHint.make("shared hint")];

  const metadata = { example: { cost: 12 } };
  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      probabilityPrecision: 1,
      decide: ({ state, decisions }) => {
        calls++;
        expect(state).toMatchObject({ hints: ["shared hint"] });
        const question = firstClassificationQuestion(decisions);
        expect(question.instructions).toContain('Record label: "same"');
        expect(question.instructions).not.toContain("private");

        return Effect.succeed({
          answers: {
            record4: membershipAnswer("mixed"),
            record3: membershipAnswer("notMember"),
            record2: membershipAnswer("member"),
            record1: membershipAnswer("undetermined"),
            record0: ProviderAnswers.Classify({
              label: "member",
              confidence: 0.91,
              probabilities: {
                member: 0.6,
                notMember: 0.3,
                mixed: 0,
                undetermined: 0,
                multipleTarget0: 0,
              },
            }),
          },
          usage: { inputTokens: 17, outputTokens: 3 },
          id: "response",
          modelId: "resolved-model",
          metadata,
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.assessMembership(input, target, { policy, hints });
    expect(calls).toBe(1);
    expect(result.target).toBe(target);
    expect(result.records).toHaveLength(5);

    for (const [index, assessment] of result.records.entries()) {
      expect(assessment.record).toBe(input[index]);
    }

    expect(Array.map(result.records, (row) => row.judgment)).toEqual([
      TaxonMembershipJudgment.cases.Undetermined.make({}),
      TaxonMembershipJudgment.cases.Undetermined.make({}),
      TaxonMembershipJudgment.cases.Member.make({}),
      TaxonMembershipJudgment.cases.NotMember.make({}),
      TaxonMembershipJudgment.cases.MixedMembership.make({}),
    ]);

    const rejected = Array.getUnsafe(result.records, 0).evidence;
    const uncertain = Array.getUnsafe(result.records, 1).evidence;
    assert(MembershipEvidence.guards.Model(rejected));
    assert(MembershipEvidence.guards.Model(uncertain));
    // DecisionModel rescales the rounded scores. Support passes, but the margin does not.
    expect(rejected.answer.label).toBe("member");
    expect(rejected.answer.confidence).toBe(0.91);
    expect(rejected.answer.probabilities.member).toBeCloseTo(2 / 3, 12);
    expect(rejected.answer.probabilities.notMember).toBeCloseTo(1 / 3, 12);
    expect(uncertain.answer.label).toBe("undetermined");
    expect(uncertain.answer).not.toHaveProperty("confidence");
    expect(result.calls).toEqual([
      {
        usage: { inputTokens: 17, outputTokens: 3 },
        maybeResponseId: Option.some("response"),
        maybeModelId: Option.some("resolved-model"),
        metadata,
      },
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "links answers to calls across more batches than workers and out-of-order completion",
  () =>
    Effect.gen(function* () {
      const releaseFirst = yield* Deferred.make<void>();
      const completed: string[] = [];
      const repeated = RecordLabel.make("repeated");
      const middle = RecordLabel.make("middle");
      const last = RecordLabel.make("last");
      const execution = CollectionExecution.make({ batchSize: 2, concurrency: 2 });

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(function* ({ decisions }) {
            const { instructions } = firstClassificationQuestion(decisions);
            assert(Predicate.isString(instructions));

            if (instructions.includes('Record label: "repeated"')) {
              yield* Deferred.await(releaseFirst);
              completed.push("first");

              return {
                answers: {
                  record1: membershipAnswer("mixed"),
                  record0: membershipAnswer("member"),
                },
                usage: { inputTokens: 17, outputTokens: 2 },
                id: "first",
              };
            }

            if (instructions.includes('Record label: "middle"')) {
              completed.push("middle");
              yield* Deferred.succeed(releaseFirst, undefined);

              return {
                answers: {
                  record0: membershipAnswer("member"),
                  record1: membershipAnswer("notMember"),
                },
                usage: { inputTokens: 23, outputTokens: 2 },
                id: "middle",
              };
            }

            expect(instructions).toContain('Record label: "last"');
            completed.push("last");

            return {
              answers: { record0: membershipAnswer("notMember") },
              usage: { inputTokens: 11, outputTokens: 1 },
              metadata: { example: { cost: 7 } },
            };
          }),
        }),
      );

      const input = [repeated, repeated, middle, repeated, last];

      const result = yield* Taxonomy.assessMembership(input, target, { execution }).pipe(
        Effect.provide(layer),
      );

      expect(Array.head(completed)).toEqual(Option.some("middle"));
      expect(Array.map(result.targetTaxa, (taxon) => taxon.record.scientificName)).toEqual([
        target,
      ]);
      expect(Array.map(result.calls, (call) => call.usage.inputTokens)).toEqual([17, 23, 11]);
      expect(Array.map(result.calls, (call) => call.metadata)).toEqual([
        {},
        {},
        { example: { cost: 7 } },
      ]);
      const lastCall = Array.getUnsafe(result.calls, 2);
      expect(lastCall.maybeResponseId).toEqual(Option.none());
      expect(lastCall.maybeModelId).toEqual(Option.none());

      const links = Array.map(result.records, ({ record, evidence }) => {
        assert(MembershipEvidence.guards.Model(evidence));
        const call = Array.get(result.calls, evidence.callIndex).pipe(Option.getOrThrow);

        return {
          record,
          question: evidence.questionId,
          label: evidence.answer.label,
          id: call.maybeResponseId,
        };
      });

      expect(links).toEqual([
        { record: repeated, question: "record0", label: "member", id: Option.some("first") },
        { record: repeated, question: "record1", label: "mixed", id: Option.some("first") },
        { record: middle, question: "record0", label: "member", id: Option.some("middle") },
        { record: repeated, question: "record1", label: "notMember", id: Option.some("middle") },
        { record: last, question: "record0", label: "notMember", id: Option.none() },
      ]);
    }),
);

it.effect("links accepted and rejected clarification answers to the original target nodes", () => {
  const oak = TaxonSet.of({ scientificName: TaxonName.make("A"), id: "first" });
  const excluded = TaxonSet.of({ scientificName: TaxonName.make("B"), id: "second" });
  const expression = TaxonSet.difference(TaxonSet.union(oak, oak), excluded);

  const answer = {
    label: "multipleTarget1",
    probabilities: {
      member: 0.05,
      notMember: 0,
      mixed: 0,
      undetermined: 0,
      multipleTarget0: 0.15,
      multipleTarget1: 0.8,
    },
  };

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        const expected = TestJson.decodeSync(`{
          "nodes": [
            {"_tag":"Difference","left":1,"right":2},
            {"_tag":"Union","operands":[3,3]},
            {"_tag":"Taxon","record":{"scientificName":"B"}},
            {"_tag":"Taxon","record":{"scientificName":"A"}}
          ], "target":0
        }`);

        expect(state).toEqual(expected);
        expect(firstClassificationQuestion(decisions).criteria).toMatchObject({
          multipleTarget0:
            "Target taxon node 3 identifies multiple entities and needs clarification.",
          multipleTarget1:
            "Target taxon node 2 identifies multiple entities and needs clarification.",
        });

        return Effect.succeed({
          answers: { record0: ProviderAnswers.Classify(answer) },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.assessMembership([records[0]], expression);
    const { evidence, judgment } = Array.head(result.records).pipe(Option.getOrThrow);
    expect(result.target).toBe(expression);
    expect(result.targetTaxa).toHaveLength(2);
    expect(Array.getUnsafe(result.targetTaxa, 0)).toBe(oak);
    assert(TaxonMembershipJudgment.guards.MultipleTaxaInTarget(judgment));
    expect(judgment.target).toBe(excluded);
    expect(Array.getUnsafe(result.targetTaxa, 1)).toBe(judgment.target);
    assert(MembershipEvidence.guards.Model(evidence));
    expect(evidence.answer).toEqual(answer);

    const policy = AcceptancePolicy.make({ minimumSupport: 0.9, minimumMargin: 0 });
    const strict = yield* Taxonomy.assessMembership([records[0]], expression, { policy });
    const rejected = Array.head(strict.records).pipe(Option.getOrThrow);
    expect(rejected.judgment).toSatisfy(TaxonMembershipJudgment.guards.Undetermined);
    assert(MembershipEvidence.guards.Model(rejected.evidence));
    expect(rejected.evidence.answer).toEqual(answer);
    expect(Array.getUnsafe(strict.targetTaxa, 1)).toBe(excluded);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "assesses empty inputs and literal empty targets without inventing model evidence",
  () => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({ decide: () => Effect.die("Unexpected transport") }),
    );

    return Effect.gen(function* () {
      const empty = yield* Taxonomy.assessMembership([], target);
      expect(empty).toEqual({ target, targetTaxa: [], records: [], calls: [] });

      const expression = TaxonSet.empty();
      const result = yield* Taxonomy.assessMembership([records[0], records[0]], expression);
      expect(result.target).toBe(expression);
      expect(result.targetTaxa).toEqual([]);
      expect(result.calls).toEqual([]);
      expect(result.records).toHaveLength(2);

      for (const assessment of result.records) {
        expect(assessment.record).toBe(records[0]);
        expect(assessment.judgment).toSatisfy(TaxonMembershipJudgment.guards.NotMember);
        expect(assessment.evidence).toEqual(MembershipEvidence.cases.EmptyTarget.make({}));
      }
    }).pipe(Effect.provide(layer));
  },
);

it.effect.each([
  ["all", Taxonomy.allRecordsBelongTo, "No"],
  ["any", Taxonomy.anyRecordBelongsTo, "No"],
  ["none", Taxonomy.noRecordBelongsTo, "Yes"],
] as const)(
  "groups outside and mixed support before answering %s",
  ([quantifier, operation, tag]) => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () =>
          Effect.succeed({
            answers: {
              record0: ProviderAnswers.Classify({
                label: "member",
                probabilities: {
                  member: 0.35,
                  notMember: 0.3,
                  mixed: 0.3,
                  undetermined: 0.05,
                  multipleTarget0: 0,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          }),
      }),
    );

    return Effect.gen(function* () {
      const membership = yield* operation(
        [RecordLabel.make("Pooled subjects")],
        TaxonName.make("Quercus"),
      );

      expect(membership).toEqual(CollectionMembershipJudgment.cases[tag].make({ quantifier }));
    }).pipe(Effect.provide(layer));
  },
);

it.effect("snapshots original record occurrences before consuming later quantifier batches", () => {
  const input = [RecordLabel.make("first"), RecordLabel.make("original second")];
  const facts: string[] = [];

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        const question = firstClassificationQuestion(decisions);
        expect(Record.keys(decisions)).toEqual(["record0"]);
        const instructions = Schema.decodeUnknownSync(Schema.String)(question.instructions);
        facts.push(instructions);

        // Caller-owned mutation verifies that later batches use the original snapshot.
        if (facts.length === 1) input[1] = RecordLabel.make("replacement second");

        return Effect.succeed(response(["member"]));
      },
    }),
  );

  return Effect.gen(function* () {
    const membership = yield* Taxonomy.allRecordsBelongTo(input, TaxonName.make("target"), {
      execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }),
    });

    expect(membership).toEqual(CollectionMembershipJudgment.cases.Yes.make({ quantifier: "all" }));
    expect(facts).toEqual([
      expect.stringContaining('Record label: "first"'),
      expect.stringContaining('Record label: "original second"'),
    ]);
    const replacement = Array.get(input, 1).pipe(Option.getOrThrow);
    expect(replacement).toBe("replacement second");
  }).pipe(Effect.provide(layer));
});

it.effect("keeps fine membership unresolved when only grouped non-membership is supported", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 0.35,
                notMember: 0.3,
                mixed: 0.3,
                undetermined: 0.05,
                multipleTarget0: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

  return Effect.gen(function* () {
    const record = RecordLabel.make("Pooled subjects");
    const target = TaxonName.make("Quercus");
    const membership = yield* Taxonomy.recordBelongsTo(record, target);
    expect(membership).toSatisfy(TaxonMembershipJudgment.guards.Undetermined);
    const partition = yield* Taxonomy.partitionRecordsByMembership([record], target);
    expect(partition.Undetermined).toEqual([record]);
  }).pipe(Effect.provide(layer));
});

it.effect("snapshots one prepared target across batches but prepares it afresh on rerun", () => {
  const targetRecord = { scientificName: TaxonName.make("A") };
  const expression = TaxonSet.of(targetRecord);
  const seen: unknown[] = [];

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        seen.push(state);
        const question = firstClassificationQuestion(decisions);

        const ExpectedCriteria = Schema.Struct({
          multipleTarget0: Schema.String.check(Schema.isPattern(/Target taxon node 0 /u)),
        });

        const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

        expect(question.criteria).toSatisfy(matchesExpectedCriteria);
        expect(
          Schema.decodeUnknownSync(namedTargetState)(state).nodes[0].record.scientificName,
        ).toBe(seen.length <= 2 ? "A" : "B");

        // Caller-owned mutation must not change the prepared request between batches.
        if (seen.length === 1) targetRecord.scientificName = TaxonName.make("B");

        return Effect.succeed(response(["multipleTarget0"]));
      },
    }),
  );

  const operation = Taxonomy.partitionRecordsByMembership(
    [RecordLabel.make("first"), RecordLabel.make("second")],
    expression,
    { execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }) },
  );

  return Effect.gen(function* () {
    const first = yield* operation;
    const second = yield* operation;

    for (const partition of [first, second]) {
      expect(partition.MultipleTaxaInTarget).toHaveLength(2);

      for (const entry of partition.MultipleTaxaInTarget) expect(entry.target).toBe(expression);
    }

    expect(seen).toEqual([
      namedTargetWire("A"),
      namedTargetWire("A"),
      namedTargetWire("B"),
      namedTargetWire("B"),
    ]);
  }).pipe(Effect.provide(layer));
});

const target = TaxonName.make("A and B");

const records = [
  RecordLabel.make("first"),
  RecordLabel.make("second"),
  RecordLabel.make("third"),
  RecordLabel.make("fourth"),
] as const;

const quantifiers = [
  ["all", Taxonomy.allRecordsBelongTo],
  ["any", Taxonomy.anyRecordBelongsTo],
  ["none", Taxonomy.noRecordBelongsTo],
] as const;

it.effect(
  "does not validate records in an unattempted later window after a decisive answer",
  () => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ decisions }) => {
          calls++;
          expect(Record.keys(decisions)).toEqual(["record0"]);
          const decision = Record.get(decisions, "record0").pipe(Option.getOrThrow);
          const instructions = Schema.decodeUnknownSync(Schema.String)(decision.instructions);
          expect(instructions).toContain('Record label: "decisive"');

          return Effect.succeed(response(["member"]));
        },
      }),
    );

    return Effect.gen(function* () {
      const membership = yield* Taxonomy.anyRecordBelongsTo(
        // @ts-expect-error Untyped input in a later, unattempted window has no record facts.
        [RecordLabel.make("decisive"), {}],
        target,
        { execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }) },
      );

      expect(membership).toEqual(
        CollectionMembershipJudgment.cases.Yes.make({ quantifier: "any" }),
      );
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

for (const [quantifier, operation] of quantifiers) {
  it.effect.each(["missing", "invalid"] as const)(
    `validates all of one ${quantifier} response before a decisive record: %s`,
    (mode) => {
      let calls = 0;

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: ({ decisions }) => {
            calls++;
            expect(Record.keys(decisions)).toEqual(["record0", "record1"]);

            const record0 = membershipAnswer(quantifier === "all" ? "notMember" : "member");
            const usage = { inputTokens: undefined, outputTokens: undefined };

            if (mode === "missing") {
              return Effect.succeed({ answers: { record0 }, usage });
            }

            const record1 = ProviderAnswers.Classify({
              label: "invented",
              probabilities: { invented: 1 },
            });

            return Effect.succeed({ answers: { record0, record1 }, usage });
          },
        }),
      );

      return Effect.gen(function* () {
        const error = yield* Effect.flip(
          operation(records, target, {
            execution: CollectionExecution.make({ batchSize: 2, concurrency: 1 }),
          }),
        );

        assert(AiError.isAiError(error));
        expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
        expect(calls).toBe(1);
      }).pipe(Effect.provide(layer));
    },
  );
}

it.effect.each(quantifiers)(
  "uses no calls for %s empty inputs and literal Empty targets",
  ([quantifier, operation]) => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({ decide: () => Effect.die("Unexpected request") }),
    );

    return Effect.gen(function* () {
      const withoutRecords =
        CollectionMembershipJudgment.cases[quantifier === "any" ? "No" : "Yes"];

      const withoutTarget =
        CollectionMembershipJudgment.cases[quantifier === "none" ? "Yes" : "No"];

      const emptyRecords = yield* operation([], target);
      expect(emptyRecords).toEqual(withoutRecords.make({ quantifier }));
      const emptyRecordsAndTarget = yield* operation([], TaxonSet.empty());
      expect(emptyRecordsAndTarget).toEqual(withoutRecords.make({ quantifier }));
      const emptyTarget = yield* operation(records, TaxonSet.empty());
      expect(emptyTarget).toEqual(withoutTarget.make({ quantifier }));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "returns fresh empty partitions/groups and preserves Empty-target occurrences without calls",
  () => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({ decide: () => Effect.die("Unexpected request") }),
    );

    return Effect.gen(function* () {
      const empty = Taxonomy.partitionRecordsByMembership([], target);
      const first = yield* empty;
      const second = yield* empty;
      expect(first).toEqual({
        Member: [],
        NotMember: [],
        MixedMembership: [],
        Undetermined: [],
        MultipleTaxaInTarget: [],
      });
      expect(first).not.toBe(second);
      expect(first.Member).not.toBe(second.Member);
      expect(first.NotMember).not.toBe(second.NotMember);
      expect(first.MixedMembership).not.toBe(second.MixedMembership);
      expect(first.Undetermined).not.toBe(second.Undetermined);
      expect(first.MultipleTaxaInTarget).not.toBe(second.MultipleTaxaInTarget);

      const partition = yield* Taxonomy.partitionRecordsByMembership(
        [records[0], records[0]],
        TaxonSet.empty(),
      );

      expect(partition.NotMember).toEqual([records[0], records[0]]);
      expect(partition.Member).toEqual([]);
      const noGroups = yield* Taxonomy.groupRecordsByTaxa(records, []);
      expect(noGroups).toMatchObject({ groups: [] });
      const grouped = yield* Taxonomy.groupRecordsByTaxa([], [target, target]);
      expect(grouped.groups).toHaveLength(2);
      const firstGroup = Array.head(grouped.groups).pipe(Option.getOrThrow);
      const secondGroup = Array.get(grouped.groups, 1).pipe(Option.getOrThrow);
      expect(firstGroup.partition).toEqual(first);
      expect(firstGroup.partition).not.toBe(secondGroup.partition);
      expect(
        grouped.pipe((value) =>
          Array.head(value.groups)
            .pipe(Option.getOrThrow)
            .partition.pipe((value) => value.Member),
        ),
      ).toEqual([]);
      const emptyTargets = yield* Taxonomy.groupRecordsByTaxa(records, [TaxonSet.empty()]);
      const emptyGroup = Array.head(emptyTargets.groups).pipe(Option.getOrThrow);
      expect(emptyGroup.partition.NotMember).toEqual(records);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("reconstructs partitions in input order after batches finish in reverse order", () =>
  Effect.gen(function* () {
    const firstStarted = yield* Deferred.make<void>();
    const secondStarted = yield* Deferred.make<void>();
    const thirdStarted = yield* Deferred.make<void>();
    const firstRelease = yield* Deferred.make<void>();
    const secondRelease = yield* Deferred.make<void>();
    const thirdRelease = yield* Deferred.make<void>();
    const thirdCompleted = yield* Deferred.make<void>();
    let calls = 0;
    let active = 0;
    let maximum = 0;
    const completed: number[] = [];

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: Effect.fnUntraced(function* ({ decisions }) {
          calls++;
          const question = firstClassificationQuestion(decisions);

          const instructions = yield* Schema.decodeUnknownEffect(Schema.String)(
            question.instructions,
          ).pipe(Effect.orDie);

          let index = 0;

          if (instructions.endsWith('Scientific name: "F"')) {
            index = 2;
          } else if (instructions.endsWith('Scientific name: "C"')) {
            index = 1;
          }

          const names = Array.get([["A", "B", "A"], ["C", "D", "E"], ["F"]], index).pipe(
            Option.getOrThrow,
          );

          expect(Record.keys(decisions)).toEqual(
            Array.map(names, (_name, local) => `record${local}`),
          );

          for (const [local, name] of names.entries()) {
            const decision = Record.get(decisions, `record${local}`).pipe(Option.getOrThrow);

            const instructions = yield* Schema.decodeUnknownEffect(Schema.String)(
              decision.instructions,
            ).pipe(Effect.orDie);

            expect(instructions).toContain(`Scientific name: "${name}"`);
          }

          active++;
          maximum = Math.max(maximum, active);

          const slot = Array.get(
            [
              {
                started: firstStarted,
                release: firstRelease,
                labels: ["member", "notMember", "member"],
              },
              {
                started: secondStarted,
                release: secondRelease,
                labels: ["multipleTarget0", "mixed", "member"],
              },
              { started: thirdStarted, release: thirdRelease, labels: ["undetermined"] },
            ],
            index,
          ).pipe(Option.getOrThrow);

          yield* Deferred.succeed(slot.started, undefined);
          yield* Deferred.await(slot.release);
          completed.push(index);
          active--;

          if (index === 2) yield* Deferred.succeed(thirdCompleted, undefined);

          return response(slot.labels);
        }),
      }),
    );

    const repeated = { scientificName: TaxonName.make("A"), sampleId: "repeat" };
    const outside = { scientificName: TaxonName.make("B"), sampleId: "outside" };
    const diagnosed = { scientificName: TaxonName.make("C"), sampleId: "diagnosed" };
    const mixed = { scientificName: TaxonName.make("D"), sampleId: "mixed" };
    const last = { scientificName: TaxonName.make("E"), sampleId: "last" };
    const tail = { scientificName: TaxonName.make("F"), sampleId: "tail" };

    const fiber = yield* Taxonomy.partitionRecordsByMembership(
      [repeated, outside, repeated, diagnosed, mixed, last, tail],
      target,
      {
        execution: CollectionExecution.make({ batchSize: 3, concurrency: 2 }),
      },
    ).pipe(Effect.provide(layer), Effect.forkChild);

    yield* Deferred.await(firstStarted);
    yield* Deferred.await(secondStarted);
    expect(calls).toBe(2);

    yield* Deferred.succeed(secondRelease, undefined);
    yield* Deferred.await(thirdStarted);
    yield* Deferred.succeed(thirdRelease, undefined);
    yield* Deferred.await(thirdCompleted);
    yield* Deferred.succeed(firstRelease, undefined);

    const partition = yield* Fiber.join(fiber);
    expect(maximum).toBe(2);
    expect(completed).toEqual([1, 2, 0]);
    expect(Array.map(partition.Member, (record) => record.sampleId)).toEqual([
      "repeat",
      "repeat",
      "last",
    ]);

    const firstMember = Array.head(partition.Member).pipe(Option.getOrThrow);
    const secondMember = Array.get(partition.Member, 1).pipe(Option.getOrThrow);
    const thirdMember = Array.get(partition.Member, 2).pipe(Option.getOrThrow);
    const nonMember = Array.head(partition.NotMember).pipe(Option.getOrThrow);
    const mixedRecord = Array.head(partition.MixedMembership).pipe(Option.getOrThrow);
    const unresolved = Array.head(partition.Undetermined).pipe(Option.getOrThrow);
    const diagnosis = Array.head(partition.MultipleTaxaInTarget).pipe(Option.getOrThrow);
    expect(firstMember).toBe(repeated);
    expect(secondMember).toBe(repeated);
    expect(thirdMember).toBe(last);
    expect(nonMember).toBe(outside);
    expect(mixedRecord).toBe(mixed);
    expect(unresolved).toBe(tail);
    expect(diagnosis.record).toBe(diagnosed);
  }),
);

const classificationQuestion = Schema.TaggedStruct("Classify", { instructions: Schema.String });

const pairedQuestions = Schema.Struct({
  record0: classificationQuestion,
  record1: classificationQuestion,
});

it.effect.each(quantifiers)(
  "awaits a successful %s window then scans input order despite reversed completion",
  ([quantifier, operation]) =>
    Effect.gen(function* () {
      const bothStarted = yield* Deferred.make<void>();
      const secondCompleted = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      let calls = 0;
      let settled = false;

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(function* ({ decisions }) {
            calls++;

            expect(Record.keys(decisions)).toEqual(["record0", "record1"]);

            const { record0, record1 } = yield* Schema.decodeUnknownEffect(pairedQuestions)(
              decisions,
            ).pipe(Effect.orDie);

            const firstBatch = record0.instructions.endsWith('Record label: "first"');

            expect(record0.instructions).toContain(
              firstBatch ? 'Record label: "first"' : 'Record label: "third"',
            );
            expect(record1.instructions).toContain(
              firstBatch ? 'Record label: "second"' : 'Record label: "fourth"',
            );

            if (calls === 2) {
              yield* Deferred.succeed(bothStarted, undefined);
            }

            yield* Deferred.await(bothStarted);

            if (firstBatch) {
              yield* Deferred.await(releaseFirst);

              return response([quantifier === "all" ? "notMember" : "member", "undetermined"]);
            }

            yield* Deferred.succeed(secondCompleted, undefined);

            return response(["multipleTarget0", "undetermined"]);
          }),
        }),
      );

      const fiber = yield* operation([...records, RecordLabel.make("unrequested")], target, {
        execution: CollectionExecution.make({ batchSize: 2, concurrency: 2 }),
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            settled = true;
          }),
        ),
        Effect.provide(layer),
        Effect.forkChild,
      );

      yield* Deferred.await(secondCompleted);

      expect(settled).toBe(false);
      expect(calls).toBe(2);

      yield* Deferred.succeed(releaseFirst, undefined);
      const result: CollectionMembershipJudgment = yield* Fiber.join(fiber);

      const expectedCase = CollectionMembershipJudgment.cases[quantifier === "any" ? "Yes" : "No"];

      expect(result).toEqual(expectedCase.make({ quantifier }));
      expect(calls).toBe(2);
    }),
);

it.effect.each(quantifiers)(
  "remembers %s uncertainty across windows without inventing a terminal answer",
  ([quantifier, operation]) => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          const firstCall = calls++ === 0;
          let label = "undetermined";

          if (!firstCall) {
            label = quantifier === "all" ? "member" : "mixed";
          }

          return Effect.succeed(response([label]));
        },
      }),
    );

    return Effect.gen(function* () {
      const membership = yield* operation(records, target, {
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }),
      });

      expect(membership).toEqual(
        CollectionMembershipJudgment.cases.Undetermined.make({ quantifier }),
      );
      expect(calls).toBe(4);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("bounds grouping batches without multiplying the cap across sequential targets", () =>
  Effect.gen(function* () {
    const firstWindowStarted = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let calls = 0;
    let active = 0;
    let maximum = 0;
    const seen: string[] = [];

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: Effect.fnUntraced(function* ({ state, decisions }) {
          const {
            nodes: [node],
          } = yield* Schema.decodeUnknownEffect(namedTargetState)(state).pipe(Effect.orDie);

          calls++;
          active++;
          maximum = Math.max(maximum, active);
          seen.push(node.record.scientificName);

          expect(Record.keys(decisions)).toEqual(["record0"]);

          if (calls === 2) {
            yield* Deferred.succeed(firstWindowStarted, undefined);
          }

          yield* Deferred.await(release);
          active--;

          return response(["member"]);
        }),
      }),
    );

    const fiber = yield* Taxonomy.groupRecordsByTaxa(
      records,
      [TaxonName.make("genus"), TaxonName.make("family")],
      {
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 2 }),
      },
    ).pipe(Effect.provide(layer), Effect.forkChild);

    yield* Deferred.await(firstWindowStarted);

    expect(seen).toEqual(["genus", "genus"]);
    expect(active).toBe(2);

    yield* Deferred.succeed(release, undefined);
    const grouped = yield* Fiber.join(fiber);

    expect(maximum).toBe(2);
    expect(seen).toEqual([
      "genus",
      "genus",
      "genus",
      "genus",
      "family",
      "family",
      "family",
      "family",
    ]);

    const genusGroup = Array.head(grouped.groups).pipe(Option.getOrThrow);
    const familyGroup = Array.get(grouped.groups, 1).pipe(Option.getOrThrow);

    expect(genusGroup.partition.Member).toEqual(records);
    expect(familyGroup.partition.Member).toEqual(records);
  }),
);

it.effect("gives independent public operations independent concurrency bounds", () =>
  Effect.gen(function* () {
    const bothStarted = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let active = 0;
    let calls = 0;
    let maximum = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: Effect.fnUntraced(function* () {
          calls++;
          active++;
          maximum = Math.max(maximum, active);

          if (calls === 2) {
            yield* Deferred.succeed(bothStarted, undefined);
          }

          yield* Deferred.await(release);
          active--;

          return response(["member"]);
        }),
      }),
    );

    const execution = CollectionExecution.make({ batchSize: 1, concurrency: 1 });

    const fiber = yield* Effect.all(
      [
        Taxonomy.partitionRecordsByMembership(records.slice(0, 2), target, { execution }),
        Taxonomy.groupRecordsByTaxa(records.slice(0, 2), [target], { execution }),
      ],
      { concurrency: 2 },
    ).pipe(Effect.provide(layer), Effect.forkChild);

    yield* Deferred.await(bothStarted);

    expect(active).toBe(2);

    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(fiber);

    expect(maximum).toBe(2);
    expect(calls).toBe(4);
  }),
);

const operations = [
  [
    "assessment",
    (execution: CollectionExecution) =>
      Taxonomy.assessMembership(records, target, { execution }).pipe(Effect.asVoid),
  ],
  [
    "partition",
    (execution: CollectionExecution) =>
      Taxonomy.partitionRecordsByMembership(records, target, { execution }).pipe(Effect.asVoid),
  ],
  [
    "group",
    (execution: CollectionExecution) =>
      Taxonomy.groupRecordsByTaxa(records, [target, TaxonName.make("unrequested target")], {
        execution,
      }).pipe(Effect.asVoid),
  ],
  [
    "all",
    (execution: CollectionExecution) =>
      Taxonomy.allRecordsBelongTo(records, target, { execution }).pipe(Effect.asVoid),
  ],
  [
    "any",
    (execution: CollectionExecution) =>
      Taxonomy.anyRecordBelongsTo(records, target, { execution }).pipe(Effect.asVoid),
  ],
  [
    "none",
    (execution: CollectionExecution) =>
      Taxonomy.noRecordBelongsTo(records, target, { execution }).pipe(Effect.asVoid),
  ],
] as const;

for (const [kind, operation] of operations) {
  it.effect.each(["missing", "invalid", "failure"] as const)(
    `fails ${kind} current batch beside a decisive answer: %s`,
    (mode) =>
      Effect.gen(function* () {
        const reason = new AiError.UnknownError({ description: "unavailable" });

        const failure = AiError.make({
          module: "TestProvider",
          method: "decide",
          reason,
        });

        const firstAnswered = yield* Deferred.make<void>();
        let calls = 0;
        let succeeded = false;

        const layer = Layer.effect(
          DecisionModel.DecisionModel,
          DecisionModel.make({
            decide: Effect.fnUntraced(function* () {
              const index = calls++;

              if (index === 0) {
                yield* Deferred.succeed(firstAnswered, undefined);

                return response([kind === "all" ? "notMember" : "member"]);
              }

              yield* Deferred.await(firstAnswered);

              if (mode === "failure") return yield* failure;

              return mode === "missing"
                ? response([])
                : {
                    answers: {
                      record0: ProviderAnswers.Classify({
                        label: "invented",
                        probabilities: { invented: 1 },
                      }),
                    },
                    usage: { inputTokens: undefined, outputTokens: undefined },
                  };
            }),
          }),
        );

        const error = yield* operation(
          CollectionExecution.make({ batchSize: 1, concurrency: 2 }),
        ).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              succeeded = true;
            }),
          ),
          Effect.provide(layer),
          Effect.flip,
        );

        const expectedReason =
          mode === "failure" ? AiError.UnknownError : AiError.InvalidOutputError;

        assert(AiError.isAiError(error));
        expect(error.reason).toBeInstanceOf(expectedReason);

        if (mode === "failure") expect(error).toBe(failure);

        expect(succeeded).toBe(false);
        expect(calls).toBe(2);
      }),
  );
}

it.effect.each(operations)(
  "interrupts %s in-flight work without success, retry, or later windows/targets",
  ([_kind, operation]) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let calls = 0;
      let interrupted = 0;
      let succeeded = false;

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: () => {
            calls++;

            return (calls === 2 ? Deferred.succeed(started, undefined) : Effect.void).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  interrupted++;
                }),
              ),
            );
          },
        }),
      );

      const fiber = yield* operation(
        CollectionExecution.make({ batchSize: 1, concurrency: 2 }),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            succeeded = true;
          }),
        ),
        Effect.provide(layer),
        Effect.forkChild,
      );

      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);

      const exit = yield* Fiber.await(fiber);

      expect(Cause.hasInterruptsOnly(Exit.getCause(exit).pipe(Option.getOrThrow))).toBe(true);
      expect(succeeded).toBe(false);
      expect(calls).toBe(2);
      expect(interrupted).toBe(2);
    }),
);

it.effect.each(operations)(
  "preserves %s defects instead of returning partial or uncertain success",
  ([_kind, operation]) => {
    const defect = new Error("Provider defect");
    let calls = 0;
    let succeeded = false;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return calls === 1 ? Effect.succeed(response(["undetermined"])) : Effect.die(defect);
        },
      }),
    );

    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        operation(CollectionExecution.make({ batchSize: 1, concurrency: 1 })).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              succeeded = true;
            }),
          ),
        ),
      );

      const cause = Exit.getCause(exit).pipe(Option.getOrThrow);

      expect(
        Array.map(Array.filter(cause.reasons, Cause.isDieReason), (reason) => reason.defect),
      ).toEqual([defect]);
      expect(calls).toBe(2);
      expect(succeeded).toBe(false);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "keeps a shared encoded expression and original-name mapping for every batch answer",
  () => {
    const firstName = TaxonName.make("A");
    const problemName = TaxonName.make('B and "C"');
    const expression = TaxonSet.union(TaxonSet.of(firstName), TaxonSet.of(problemName));
    const first = { label: RecordLabel.make('voucher "one"\nline'), sampleId: "one" };
    const second = { scientificName: TaxonName.make("second name"), sampleId: "two" };

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          // The independent wire fixture preserves both the union and its node mapping.
          expect(state).toEqual(
            TestJson.decodeSync(`{
            "nodes": [
              { "_tag": "Union", "operands": [1, 2] },
              { "_tag": "Taxon", "record": { "scientificName": "A" } },
              { "_tag": "Taxon", "record": { "scientificName": "B and \\"C\\"" } }
            ],
            "target": 0
          }`),
          );

          expect(Record.keys(decisions)).toEqual(["record0", "record1"]);

          const { record0, record1 } = Schema.decodeUnknownSync(pairedQuestions)(decisions);

          expect(record0.instructions).toContain('Record label: "voucher \\"one\\"\\nline"');
          expect(record1.instructions).toContain('Scientific name: "second name"');

          return Effect.succeed({
            answers: {
              record0: ProviderAnswers.Classify({
                label: "multipleTarget1",
                probabilities: {
                  member: 0,
                  notMember: 0,
                  mixed: 0,
                  undetermined: 0,
                  multipleTarget0: 0,
                  multipleTarget1: 1,
                },
              }),
              record1: ProviderAnswers.Classify({
                label: "member",
                probabilities: {
                  member: 0.6,
                  notMember: 0,
                  mixed: 0,
                  undetermined: 0,
                  multipleTarget0: 0.4,
                  multipleTarget1: 0,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const partition = yield* Taxonomy.partitionRecordsByMembership([first, second], expression, {
        policy: AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0 }),
      });

      expect(partition.MultipleTaxaInTarget).toEqual([
        { record: first, target: TaxonSet.of(problemName) },
      ]);

      const diagnosis = Array.head(partition.MultipleTaxaInTarget).pipe(Option.getOrThrow);
      const unresolved = Array.head(partition.Undetermined).pipe(Option.getOrThrow);

      expect(diagnosis.record).toBe(first);
      expect(unresolved).toBe(second);
      expect(partition.Member).toEqual([]);
    }).pipe(Effect.provide(layer));
  },
);

for (const [quantifier, operation] of quantifiers) {
  it.effect.each([
    {
      behavior: "uses decisive support despite a selected uncertainty label",
      label: "undetermined",
      probabilities: { member: 0.9, notMember: 0, mixed: 0, undetermined: 0.1, multipleTarget0: 0 },
      options: {},
      expectedCase: CollectionMembershipJudgment.cases[quantifier === "none" ? "No" : "Yes"],
    },
    {
      behavior: "includes clarification in the pooled non-membership margin",
      label: "notMember",
      probabilities: {
        member: 0,
        notMember: 0.3,
        mixed: 0.3,
        undetermined: 0,
        multipleTarget0: 0.4,
      },
      options: { policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.3 }) },
      expectedCase: CollectionMembershipJudgment.cases.Undetermined,
    },
    {
      behavior: "includes uncertainty in the pooled non-membership margin",
      label: "notMember",
      probabilities: {
        member: 0,
        notMember: 0.3,
        mixed: 0.3,
        undetermined: 0.4,
        multipleTarget0: 0,
      },
      options: { policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.3 }) },
      expectedCase: CollectionMembershipJudgment.cases.Undetermined,
    },
  ])(`${quantifier} $behavior`, ({ label, probabilities, options, expectedCase }) =>
    Effect.gen(function* () {
      const result = yield* operation([RecordLabel.make("subject")], TaxonName.make("A"), options);
      expect(result).toEqual(expectedCase.make({ quantifier }));
    }).pipe(
      Effect.provide(
        Layer.effect(
          DecisionModel.DecisionModel,
          DecisionModel.make({
            decide: () =>
              Effect.succeed({
                answers: { record0: ProviderAnswers.Classify({ label, probabilities }) },
                usage: { inputTokens: undefined, outputTokens: undefined },
              }),
          }),
        ),
      ),
    ),
  );
}

const firstTaxon = TaxonSet.of(TaxonName.make("A"));

const secondTaxon = TaxonSet.of(TaxonName.make("B"));

const thirdTaxon = TaxonSet.of(TaxonName.make("C"));

it.effect.each([
  {
    behavior: "finds the first supported clarification after zero scores",
    label: "multipleTarget2",
    clarifications: { multipleTarget0: 0, multipleTarget1: 0, multipleTarget2: 1 },
    margin: 1,
    maybeRecordTarget: Option.some(thirdTaxon),
    maybeQuantifierTarget: Option.some(thirdTaxon),
  },
  {
    behavior: "rejects a selected runner-up but lets the quantifier use the leader",
    label: "multipleTarget0",
    clarifications: { multipleTarget0: 0.25, multipleTarget1: 0.75, multipleTarget2: 0 },
    margin: 0.5,
    maybeRecordTarget: Option.none(),
    maybeQuantifierTarget: Option.some(secondTaxon),
  },
  {
    behavior: "rejects tied clarifications even at zero margin",
    label: "multipleTarget0",
    clarifications: { multipleTarget0: 0.5, multipleTarget1: 0.5, multipleTarget2: 0 },
    margin: 0,
    maybeRecordTarget: Option.none(),
    maybeQuantifierTarget: Option.none(),
  },
  {
    behavior: "keeps the previous leader as a competitor when a later score wins",
    label: "multipleTarget1",
    clarifications: { multipleTarget0: 0.375, multipleTarget1: 0.625, multipleTarget2: 0 },
    margin: 0.5,
    maybeRecordTarget: Option.none(),
    maybeQuantifierTarget: Option.none(),
  },
  {
    behavior: "retains the runner-up when a weaker clarification comes last",
    label: "multipleTarget0",
    clarifications: { multipleTarget0: 0.625, multipleTarget1: 0.25, multipleTarget2: 0.125 },
    margin: 0.5,
    maybeRecordTarget: Option.none(),
    maybeQuantifierTarget: Option.none(),
  },
  {
    behavior: "accepts the original taxon at the exact lead over the runner-up",
    label: "multipleTarget0",
    clarifications: { multipleTarget0: 0.625, multipleTarget1: 0.25, multipleTarget2: 0.125 },
    margin: 0.375,
    maybeRecordTarget: Option.some(firstTaxon),
    maybeQuantifierTarget: Option.some(firstTaxon),
  },
  {
    behavior: "weighs pooled outside and mixed support against clarification only for quantifiers",
    label: "multipleTarget0",
    clarifications: { multipleTarget0: 0.5625, multipleTarget1: 0, multipleTarget2: 0 },
    notMember: 0.25,
    mixed: 0.1875,
    margin: 0.25,
    maybeRecordTarget: Option.some(firstTaxon),
    maybeQuantifierTarget: Option.none(),
  },
])(
  "$behavior",
  ({
    label,
    clarifications,
    notMember = 0,
    mixed = 0,
    margin,
    maybeRecordTarget,
    maybeQuantifierTarget,
  }) => {
    const expression = TaxonSet.unionAll([firstTaxon, secondTaxon, thirdTaxon]);
    const record = RecordLabel.make("sample");
    const policy = AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: margin });

    const answer = ProviderAnswers.Classify({
      label,
      probabilities: { member: 0, notMember, mixed, undetermined: 0, ...clarifications },
    });

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () =>
          Effect.succeed({
            answers: { record0: answer },
            usage: { inputTokens: 1, outputTokens: 1 },
          }),
      }),
    );

    return Effect.gen(function* () {
      const assessed = yield* Taxonomy.assessMembership([record], expression, { policy });
      const row = Array.head(assessed.records).pipe(Option.getOrThrow);

      assert(MembershipEvidence.guards.Model(row.evidence));
      expect(row.evidence.answer.label).toBe(label);
      expect(row.evidence.answer.probabilities).toEqual(answer.probabilities);

      if (Option.isSome(maybeRecordTarget)) {
        assert(TaxonMembershipJudgment.guards.MultipleTaxaInTarget(row.judgment));
        expect(row.judgment.target).toBe(maybeRecordTarget.value);
      } else {
        expect(row.judgment).toSatisfy(TaxonMembershipJudgment.guards.Undetermined);
      }

      const any = yield* Taxonomy.anyRecordBelongsTo([record], expression, { policy });

      if (Option.isSome(maybeQuantifierTarget)) {
        assert(CollectionMembershipJudgment.guards.MultipleTaxaInTarget(any));
        expect(any.target).toBe(maybeQuantifierTarget.value);
      } else {
        expect(any).toEqual(
          CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "any" }),
        );
      }
    }).pipe(Effect.provide(layer));
  },
);

it.effect("keeps a quantified membership and later clarification tie unresolved", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 0.5,
                notMember: 0,
                mixed: 0,
                undetermined: 0,
                multipleTarget0: 0.5,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.anyRecordBelongsTo([RecordLabel.make("record")], target, {
      policy: AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: 0 }),
    });

    expect(result).toEqual(
      CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "any" }),
    );
  }).pipe(Effect.provide(layer));
});

it.effect("retains the original late clarification leader at quantified policy boundaries", () => {
  const a = TaxonSet.of(TaxonName.make("A"));
  const b = TaxonSet.of(TaxonName.make("B"));
  const expression = TaxonSet.union(a, b);

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 0.3,
                notMember: 0,
                mixed: 0,
                undetermined: 0,
                multipleTarget0: 0.1,
                multipleTarget1: 0.6,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.anyRecordBelongsTo([RecordLabel.make("record")], expression, {
      policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.3 }),
    });

    const expected = CollectionMembershipJudgment.cases.MultipleTaxaInTarget.make({
      quantifier: "any",
      target: b,
    });

    expect(result).toEqual(expected);

    if (!CollectionMembershipJudgment.guards.MultipleTaxaInTarget(result))
      throw new Error("Expected clarification");

    expect(result.target).toBe(b);
  }).pipe(Effect.provide(layer));
});

it.effect.each(quantifiers)(
  "stops %s after an ordered diagnosis, without launching another window",
  ([quantifier, operation]) => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.succeed(response(["multipleTarget0"]));
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* operation(records, target, {
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }),
      });

      const expected = CollectionMembershipJudgment.cases.MultipleTaxaInTarget.make({
        quantifier,
        target: TaxonSet.of(target),
      });

      expect(result).toEqual(expected);
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect.each(quantifiers)(
  "threads %s policy through successive windows and accepts later decisive answers",
  ([quantifier, operation]) => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          if (calls === 1) {
            return Effect.succeed({
              answers: {
                record0: ProviderAnswers.Classify({
                  label: "multipleTarget0",
                  probabilities: {
                    member: 0.4,
                    notMember: 0,
                    mixed: 0,
                    undetermined: 0,
                    multipleTarget0: 0.6,
                  },
                }),
              },
              usage: { inputTokens: undefined, outputTokens: undefined },
            });
          } else {
            return Effect.succeed(response([quantifier === "all" ? "mixed" : "member"]));
          }
        },
      }),
    );

    return Effect.gen(function* () {
      const membership = yield* operation(records, target, {
        policy: AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0 }),
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }),
      });

      const expectedCase = CollectionMembershipJudgment.cases[quantifier === "any" ? "Yes" : "No"];

      expect(membership).toEqual(expectedCase.make({ quantifier }));
      expect(calls).toBe(2);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "retains each target's mixed, uncertain, and diagnosed records beside another group's membership",
  () => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.succeed(
            calls === 1
              ? response(["member", "member", "member"])
              : response(["mixed", "undetermined", "multipleTarget0"]),
          );
        },
      }),
    );

    return Effect.gen(function* () {
      const grouped = yield* Taxonomy.groupRecordsByTaxa(records.slice(0, 3), [
        target,
        TaxonName.make("other"),
      ]);

      const firstGroup = Array.head(grouped.groups).pipe(Option.getOrThrow);
      const secondGroup = Array.get(grouped.groups, 1).pipe(Option.getOrThrow);

      expect(firstGroup.partition.Member).toEqual(records.slice(0, 3));
      expect(secondGroup.partition.MixedMembership).toEqual([records[0]]);
      expect(secondGroup.partition.Undetermined).toEqual([records[1]]);
      expect(secondGroup.partition.MultipleTaxaInTarget).toEqual([
        { record: records[2], target: TaxonSet.of(TaxonName.make("other")) },
      ]);
      expect(calls).toBe(2);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("threads grouping policy without sharing or caching repeated executions", () => {
  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () => {
        calls++;

        return Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 0.7,
                notMember: 0.3,
                mixed: 0,
                undetermined: 0,
                multipleTarget0: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const program = Taxonomy.groupRecordsByTaxa([records[0]], [target], {
      policy: AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0 }),
    });

    const first = yield* program;
    const second = yield* program;

    const firstGroup = Array.head(first.groups).pipe(Option.getOrThrow);
    const secondGroup = Array.head(second.groups).pipe(Option.getOrThrow);

    expect(firstGroup.partition.Undetermined).toEqual([records[0]]);
    expect(secondGroup.partition.Undetermined).toEqual([records[0]]);

    expect(second).not.toBe(first);
    expect(second.groups).not.toBe(first.groups);
    expect(secondGroup.partition).not.toBe(firstGroup.partition);
    expect(calls).toBe(2);
  }).pipe(Effect.provide(layer));
});

it.effect("interrupts sibling batches on a window failure and launches no later window", () =>
  Effect.gen(function* () {
    const bothStarted = yield* Deferred.make<void>();

    const reason = new AiError.UnknownError({ description: "failed window" });

    const failure = AiError.make({
      module: "TestProvider",
      method: "decide",
      reason,
    });

    let calls = 0;
    let interrupted = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: Effect.fnUntraced(function* () {
          const index = calls++;

          if (index === 1) yield* Deferred.succeed(bothStarted, undefined);
          yield* Deferred.await(bothStarted);

          if (index === 0) return yield* failure;

          return yield* Effect.never.pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                interrupted++;
              }),
            ),
          );
        }),
      }),
    );

    const error = yield* Effect.flip(
      Taxonomy.anyRecordBelongsTo(records, target, {
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 2 }),
      }).pipe(Effect.provide(layer)),
    );

    expect(error).toBe(failure);
    expect(calls).toBe(2);
    expect(interrupted).toBe(1);
  }),
);

const defaultOperations = [
  [
    "assessment",
    (input: readonly RecordLabel[]) => Taxonomy.assessMembership(input, target).pipe(Effect.asVoid),
  ],
  [
    "partition",
    (input: readonly RecordLabel[]) =>
      Taxonomy.partitionRecordsByMembership(input, target).pipe(Effect.asVoid),
  ],
  [
    "group",
    (input: readonly RecordLabel[]) =>
      Taxonomy.groupRecordsByTaxa(input, [target]).pipe(Effect.asVoid),
  ],
  [
    "all",
    (input: readonly RecordLabel[]) =>
      Taxonomy.allRecordsBelongTo(input, target).pipe(Effect.asVoid),
  ],
  [
    "any",
    (input: readonly RecordLabel[]) =>
      Taxonomy.anyRecordBelongsTo(input, target).pipe(Effect.asVoid),
  ],
  [
    "none",
    (input: readonly RecordLabel[]) =>
      Taxonomy.noRecordBelongsTo(input, target).pipe(Effect.asVoid),
  ],
] as const;

it.effect.each(defaultOperations)(
  "defaults %s to 16 records per batch and one in-flight call",
  ([kind, operation]) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let active = 0;
      let maximum = 0;
      const sizes: number[] = [];

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(function* ({ decisions }) {
            active++;
            maximum = Math.max(maximum, active);
            sizes.push(Record.size(decisions));

            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(release);
            active--;

            return response(
              Array.replicate(
                kind === "any" || kind === "none" ? "notMember" : "member",
                Record.size(decisions),
              ),
            );
          }),
        }),
      );

      const fiber = yield* operation(Array.replicate(records[0], 33)).pipe(
        Effect.provide(layer),
        Effect.forkChild,
      );

      yield* Deferred.await(started);

      expect(sizes).toEqual([16]);
      expect(active).toBe(1);

      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(fiber);

      expect(sizes).toEqual([16, 16, 1]);
      expect(maximum).toBe(1);
    }),
);

it.effect("does not turn nonliteral empty expressions into collection shortcuts", () => {
  let calls = 0;
  const expression = TaxonSet.difference(TaxonSet.empty(), TaxonSet.empty());

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state }) => {
        calls++;

        // A difference of empty nodes must remain a nonliteral graph on the wire.
        expect(state).toEqual(
          TestJson.decodeSync(
            '{"nodes":[{"_tag":"Difference","left":1,"right":2},{"_tag":"Empty"},{"_tag":"Empty"}],"target":0}',
          ),
        );

        return Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "undetermined",
              probabilities: { member: 0, notMember: 0, mixed: 0, undetermined: 1 },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.assessMembership([records[0]], expression);
    const assessment = Array.head(result.records).pipe(Option.getOrThrow);
    expect(assessment.evidence).toSatisfy(MembershipEvidence.guards.Model);
    expect(assessment.judgment).toSatisfy(TaxonMembershipJudgment.guards.Undetermined);

    const partition = yield* Taxonomy.partitionRecordsByMembership([records[0]], expression);
    expect(partition.Undetermined).toEqual([records[0]]);

    const membership = yield* Taxonomy.anyRecordBelongsTo([records[0]], expression);
    expect(membership).toEqual(
      CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "any" }),
    );
    expect(calls).toBe(3);
  }).pipe(Effect.provide(layer));
});

it.effect("rejects invalid original records/targets before transporting their batch", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({ decide: () => Effect.die("Unexpected transport") }),
  );

  return Effect.gen(function* () {
    const malformedTarget = Schema.TaggedStruct("Difference", {
      left: Schema.Unknown,
    }).make({ left: TaxonSet.empty() });

    const invalidRecords = [
      // @ts-expect-error Untyped caller supplies a record without facts.
      Taxonomy.assessMembership([{}], target).pipe(Effect.asVoid),
      // @ts-expect-error Untyped caller supplies a record without facts.
      Taxonomy.partitionRecordsByMembership([{}], target).pipe(Effect.asVoid),
      // @ts-expect-error Untyped caller supplies a blank target name.
      Taxonomy.groupRecordsByTaxa(records, [" "]).pipe(Effect.asVoid),
      // @ts-expect-error Untyped caller supplies a malformed recursive target.
      Taxonomy.allRecordsBelongTo(records, malformedTarget).pipe(Effect.asVoid),
      // @ts-expect-error Untyped caller supplies an invalid record.
      Taxonomy.anyRecordBelongsTo([42], target).pipe(Effect.asVoid),
      // @ts-expect-error Untyped caller supplies a blank record label.
      Taxonomy.noRecordBelongsTo([" "], target).pipe(Effect.asVoid),
    ];

    for (const operation of invalidRecords) {
      const error = yield* Effect.flip(operation);
      assert(error instanceof Errors.InvalidInput);
      expect(error.cause).toSatisfy(Schema.isSchemaError);
    }
  }).pipe(Effect.provide(layer));
});

it.effect("reports a cyclic target from graph compilation before transport", () => {
  const cyclic = TaxonSet.union(TaxonSet.empty(), TaxonSet.empty());
  // Deliberate mutation exercises cycle rejection beyond the public constructors.
  Reflect.set(cyclic, "operands", [cyclic]);

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({ decide: () => Effect.die("Unexpected transport") }),
  );

  return Effect.gen(function* () {
    const error = yield* Effect.flip(
      Taxonomy.anyRecordBelongsTo([RecordLabel.make("subject")], cyclic),
    );

    assert(AiError.isAiError(error));
    expect(error).toMatchObject({ module: "TaxonSetGraph", method: "compile" });
    expect(error.reason).toBeInstanceOf(AiError.InvalidUserInputError);
  }).pipe(Effect.provide(layer));
});

it.each([0, -1, 1.5, Infinity, NaN])("rejects invalid collection execution bound %s", (value) => {
  expect(() => CollectionExecution.make({ batchSize: value, concurrency: 1 })).toThrow();
  expect(() => CollectionExecution.make({ batchSize: 1, concurrency: value })).toThrow();
});

it.effect.each([
  ["all", ["member", "member"], CollectionMembershipJudgment.cases.Yes.make({ quantifier: "all" })],
  [
    "all",
    ["member", "notMember"],
    CollectionMembershipJudgment.cases.No.make({ quantifier: "all" }),
  ],
  ["all", ["member", "mixed"], CollectionMembershipJudgment.cases.No.make({ quantifier: "all" })],
  [
    "all",
    ["undetermined", "member"],
    CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "all" }),
  ],
  [
    "any",
    ["notMember", "mixed"],
    CollectionMembershipJudgment.cases.No.make({ quantifier: "any" }),
  ],
  [
    "any",
    ["undetermined", "member"],
    CollectionMembershipJudgment.cases.Yes.make({ quantifier: "any" }),
  ],
  [
    "any",
    ["mixed", "undetermined"],
    CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "any" }),
  ],
  [
    "none",
    ["mixed", "notMember"],
    CollectionMembershipJudgment.cases.Yes.make({ quantifier: "none" }),
  ],
  [
    "none",
    ["undetermined", "member"],
    CollectionMembershipJudgment.cases.No.make({ quantifier: "none" }),
  ],
  [
    "none",
    ["undetermined", "mixed"],
    CollectionMembershipJudgment.cases.Undetermined.make({ quantifier: "none" }),
  ],
] as const)("maps %s whole-record fixture %s", ([quantifier, labels, expected]) => {
  const [, operation] = Array.findFirst(quantifiers, ([kind]) => kind === quantifier).pipe(
    Option.getOrThrow,
  );

  return Effect.gen(function* () {
    const membership = yield* operation(records.slice(0, 2), target);
    expect(membership).toEqual(expected);
  }).pipe(
    Effect.provide(
      Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({ decide: () => Effect.succeed(response(labels)) }),
      ),
    ),
  );
});

for (const [quantifier, operation] of quantifiers) {
  const decisive = quantifier === "all" ? "mixed" : "member";
  it.effect.each([
    [
      "decisive before diagnosis",
      ["undetermined", decisive, "multipleTarget0"],
      CollectionMembershipJudgment.cases[quantifier === "any" ? "Yes" : "No"].make({ quantifier }),
    ],
    [
      "diagnosis before decisive",
      ["undetermined", "multipleTarget0", decisive],
      CollectionMembershipJudgment.cases.MultipleTaxaInTarget.make({
        quantifier,
        target: TaxonSet.of(target),
      }),
    ],
  ] as const)(`scans ${quantifier} in record order: %s`, ([_case, labels, expected]) =>
    Effect.gen(function* () {
      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({ decide: () => Effect.succeed(response(labels)) }),
      );

      const membership = yield* operation(records.slice(0, 3), target).pipe(Effect.provide(layer));
      expect(membership).toEqual(expected);
    }),
  );
}

it.effect("uses default batches of 16 and independently applies policy to each answer", () => {
  const sizes: number[] = [];

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        sizes.push(Record.size(decisions));

        return Effect.succeed({
          answers: Record.map(decisions, (): DecisionModel.ProviderClassifyAnswer =>
            ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 0.75,
                notMember: 0.25,
                mixed: 0,
                undetermined: 0,
                multipleTarget0: 0,
              },
            }),
          ),
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const repeated = Array.replicate(RecordLabel.make("same occurrence text"), 35);

    const partition = yield* Taxonomy.partitionRecordsByMembership(repeated, target, {
      policy: AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0 }),
    });

    expect(sizes).toEqual([16, 16, 3]);
    expect(partition.Member).toEqual([]);
    expect(partition.Undetermined).toEqual(repeated);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "associates cross-batch repeated references with their own answers after full reversal",
  () =>
    Effect.gen(function* () {
      const firstStarted = yield* Deferred.make<void>();
      const secondStarted = yield* Deferred.make<void>();
      const thirdStarted = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      const releaseSecond = yield* Deferred.make<void>();
      const releaseThird = yield* Deferred.make<void>();
      const secondFinished = yield* Deferred.make<void>();
      const thirdFinished = yield* Deferred.make<void>();
      const first = TaxonomicRecord.make({ scientificName: TaxonName.make("first sentinel") });
      const second = TaxonomicRecord.make({ scientificName: TaxonName.make("second sentinel") });
      const third = TaxonomicRecord.make({ scientificName: TaxonName.make("third sentinel") });
      const shared = { scientificName: TaxonName.make("shared"), sampleId: "same object" };
      const outside = TaxonomicRecord.make({ scientificName: TaxonName.make("outside") });
      const uncertain = TaxonomicRecord.make({ scientificName: TaxonName.make("uncertain") });
      const completed: string[] = [];

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(function* ({ decisions }) {
            const question = firstClassificationQuestion(decisions);

            const instructions = yield* Schema.decodeUnknownEffect(Schema.String)(
              question.instructions,
            ).pipe(Effect.orDie);

            if (instructions.endsWith('Scientific name: "first sentinel"')) {
              expect(Record.keys(decisions)).toEqual(["record0", "record1", "record2"]);

              const sharedQuestion = Record.get(decisions, "record1").pipe(Option.getOrThrow);
              const outsideQuestion = Record.get(decisions, "record2").pipe(Option.getOrThrow);

              const sharedInstructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                sharedQuestion.instructions,
              ).pipe(Effect.orDie);

              const outsideInstructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                outsideQuestion.instructions,
              ).pipe(Effect.orDie);

              expect(sharedInstructions).toContain('Scientific name: "shared"');
              expect(outsideInstructions).toContain('Scientific name: "outside"');

              yield* Deferred.succeed(firstStarted, undefined);
              yield* Deferred.await(releaseFirst);
              completed.push("first");

              return response(["member", "member", "notMember"]);
            }

            if (instructions.endsWith('Scientific name: "second sentinel"')) {
              expect(Record.keys(decisions)).toEqual(["record0", "record1", "record2"]);

              const sharedQuestion = Record.get(decisions, "record1").pipe(Option.getOrThrow);
              const uncertainQuestion = Record.get(decisions, "record2").pipe(Option.getOrThrow);

              const sharedInstructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                sharedQuestion.instructions,
              ).pipe(Effect.orDie);

              const uncertainInstructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                uncertainQuestion.instructions,
              ).pipe(Effect.orDie);

              expect(sharedInstructions).toContain('Scientific name: "shared"');
              expect(uncertainInstructions).toContain('Scientific name: "uncertain"');

              yield* Deferred.succeed(secondStarted, undefined);
              yield* Deferred.await(releaseSecond);
              completed.push("second");
              yield* Deferred.succeed(secondFinished, undefined);

              return response(["mixed", "multipleTarget0", "undetermined"]);
            }

            expect(instructions).toContain('Scientific name: "third sentinel"');
            expect(Record.keys(decisions)).toEqual(["record0", "record1"]);

            const sharedQuestion = Record.get(decisions, "record1").pipe(Option.getOrThrow);

            const sharedInstructions = yield* Schema.decodeUnknownEffect(Schema.String)(
              sharedQuestion.instructions,
            ).pipe(Effect.orDie);

            expect(sharedInstructions).toContain('Scientific name: "shared"');

            yield* Deferred.succeed(thirdStarted, undefined);
            yield* Deferred.await(releaseThird);
            completed.push("third");
            yield* Deferred.succeed(thirdFinished, undefined);

            return response(["member", "notMember"]);
          }),
        }),
      );

      const fiber = yield* Taxonomy.partitionRecordsByMembership(
        [first, shared, outside, second, shared, uncertain, third, shared],
        target,
        { execution: CollectionExecution.make({ batchSize: 3, concurrency: 3 }) },
      ).pipe(Effect.provide(layer), Effect.forkChild);

      yield* Deferred.await(firstStarted);
      yield* Deferred.await(secondStarted);
      yield* Deferred.await(thirdStarted);
      yield* Deferred.succeed(releaseThird, undefined);
      yield* Deferred.await(thirdFinished);
      yield* Deferred.succeed(releaseSecond, undefined);
      yield* Deferred.await(secondFinished);
      yield* Deferred.succeed(releaseFirst, undefined);

      const partition = yield* Fiber.join(fiber);

      expect(completed).toEqual(["third", "second", "first"]);
      expect(partition).toEqual({
        Member: [first, shared, third],
        NotMember: [outside, shared],
        MixedMembership: [second],
        Undetermined: [uncertain],
        MultipleTaxaInTarget: [{ record: shared, target: TaxonSet.of(target) }],
      });

      const firstMember = Array.head(partition.Member).pipe(Option.getOrThrow);
      const secondMember = Array.get(partition.Member, 1).pipe(Option.getOrThrow);
      const thirdMember = Array.get(partition.Member, 2).pipe(Option.getOrThrow);
      const firstNonMember = Array.head(partition.NotMember).pipe(Option.getOrThrow);
      const secondNonMember = Array.get(partition.NotMember, 1).pipe(Option.getOrThrow);
      const mixed = Array.head(partition.MixedMembership).pipe(Option.getOrThrow);
      const unresolved = Array.head(partition.Undetermined).pipe(Option.getOrThrow);
      const diagnosis = Array.head(partition.MultipleTaxaInTarget).pipe(Option.getOrThrow);

      expect(firstMember).toBe(first);
      expect(secondMember).toBe(shared);
      expect(thirdMember).toBe(third);
      expect(firstNonMember).toBe(outside);
      expect(secondNonMember).toBe(shared);
      expect(mixed).toBe(second);
      expect(unresolved).toBe(uncertain);
      expect(diagnosis.record).toBe(shared);
    }),
);

it.effect.each(["failure", "interrupt"] as const)(
  "isolates independent operations after A %s and reruns the identical A Effect freshly",
  (mode) =>
    Effect.gen(function* () {
      const bStarted = yield* Deferred.make<void>();
      const releaseB = yield* Deferred.make<void>();
      const aReachedFault = yield* Deferred.make<void>();
      const releaseFault = yield* Deferred.make<void>();
      const aFirst = TaxonomicRecord.make({ scientificName: TaxonName.make("A first") });
      const aSecond = TaxonomicRecord.make({ scientificName: TaxonName.make("A second") });
      const bRecord = TaxonomicRecord.make({ scientificName: TaxonName.make("B only") });

      const reason = new AiError.UnknownError({ description: "A failed after progress" });

      const failure = AiError.make({
        module: "TestProvider",
        method: "decide",
        reason,
      });

      let aFinalized = 0;
      let bFinalized = 0;
      let bSucceeded = false;

      const aLayer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(
            function* ({ decisions }) {
              const question = firstClassificationQuestion(decisions);

              const instructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                question.instructions,
              ).pipe(Effect.orDie);

              if (instructions.endsWith('Scientific name: "A first"')) {
                // B must already be pending when A makes successful progress.
                yield* Deferred.await(bStarted);

                return response(["member"]);
              }

              expect(instructions).toContain('Scientific name: "A second"');

              yield* Deferred.succeed(aReachedFault, undefined);
              yield* Deferred.await(releaseFault);

              if (mode === "failure") return yield* failure;

              return yield* Effect.never;
            },
            Effect.ensuring(
              Effect.sync(() => {
                aFinalized++;
              }),
            ),
          ),
        }),
      );

      const bLayer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(
            function* () {
              yield* Deferred.succeed(bStarted, undefined);
              yield* Deferred.await(releaseB);

              return response(["mixed"]);
            },
            Effect.ensuring(
              Effect.sync(() => {
                bFinalized++;
              }),
            ),
          ),
        }),
      );

      const operationA = Taxonomy.partitionRecordsByMembership([aFirst, aSecond], target, {
        execution: CollectionExecution.make({ batchSize: 1, concurrency: 1 }),
      });

      const fiberB = yield* Taxonomy.partitionRecordsByMembership([bRecord], target).pipe(
        Effect.provide(bLayer),
        Effect.tap(() =>
          Effect.sync(() => {
            bSucceeded = true;
          }),
        ),
        Effect.forkChild,
      );

      const fiberA = yield* operationA.pipe(Effect.provide(aLayer), Effect.forkChild);
      yield* Deferred.await(aReachedFault);

      expect(aFinalized).toBe(1);

      if (mode === "failure") yield* Deferred.succeed(releaseFault, undefined);
      else yield* Fiber.interrupt(fiberA);

      const exitA = yield* Fiber.await(fiberA);
      const causeA = Exit.getCause(exitA).pipe(Option.getOrThrow);

      if (mode === "failure") {
        expect(causeA.reasons).toHaveLength(1);
        expect(Cause.findErrorOption(causeA).pipe(Option.getOrThrow)).toBe(failure);
      } else expect(Cause.hasInterruptsOnly(causeA)).toBe(true);

      expect(aFinalized).toBe(2);
      expect(bFinalized).toBe(0);
      expect(bSucceeded).toBe(false);

      yield* Deferred.succeed(releaseB, undefined);
      const partitionB = yield* Fiber.join(fiberB);

      expect(partitionB).toEqual({
        Member: [],
        NotMember: [],
        MixedMembership: [bRecord],
        Undetermined: [],
        MultipleTaxaInTarget: [],
      });

      const mixedB = Array.head(partitionB.MixedMembership).pipe(Option.getOrThrow);
      expect(mixedB).toBe(bRecord);
      expect(bFinalized).toBe(1);

      const freshLayer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: () => Effect.succeed(response(["multipleTarget0"])),
        }),
      );

      const fresh = yield* operationA.pipe(Effect.provide(freshLayer));

      expect(fresh).toEqual({
        Member: [],
        NotMember: [],
        MixedMembership: [],
        Undetermined: [],
        MultipleTaxaInTarget: [
          { record: aFirst, target: TaxonSet.of(target) },
          { record: aSecond, target: TaxonSet.of(target) },
        ],
      });

      const firstDiagnosis = Array.head(fresh.MultipleTaxaInTarget).pipe(Option.getOrThrow);
      const secondDiagnosis = Array.get(fresh.MultipleTaxaInTarget, 1).pipe(Option.getOrThrow);

      expect(firstDiagnosis.record).toBe(aFirst);
      expect(secondDiagnosis.record).toBe(aSecond);
      expect(aFinalized).toBe(2);
    }),
);

it.effect.each(["failure", "interrupt"] as const)(
  "discards completed groups after middle-target %s and rereads repeated expressions on rerun",
  (mode) =>
    Effect.gen(function* () {
      const middleBlocked = yield* Deferred.make<void>();
      const targetRecord = { scientificName: TaxonName.make("before") };
      const expression = TaxonSet.of(targetRecord);
      const middle = TaxonSet.of(TaxonName.make("middle"));
      const first = TaxonomicRecord.make({ scientificName: TaxonName.make("first record") });
      const second = TaxonomicRecord.make({ scientificName: TaxonName.make("second record") });

      const reason = new AiError.UnknownError({ description: "middle failed" });

      const failure = AiError.make({
        module: "TestProvider",
        method: "decide",
        reason,
      });

      const seen: string[] = [];
      let attempts = 0;
      let finalized = 0;
      let succeeded = false;

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(
            function* ({ state, decisions }) {
              attempts++;

              const {
                nodes: [node],
              } = yield* Schema.decodeUnknownEffect(namedTargetState)(state).pipe(Effect.orDie);

              seen.push(node.record.scientificName);

              if (node.record.scientificName === "before") return response(["member"]);

              expect(node.record.scientificName).toBe("middle");

              const question = firstClassificationQuestion(decisions);

              const instructions = yield* Schema.decodeUnknownEffect(Schema.String)(
                question.instructions,
              ).pipe(Effect.orDie);

              if (instructions.endsWith('Scientific name: "first record"')) {
                yield* Deferred.await(middleBlocked);

                if (mode === "failure") return yield* failure;

                return yield* Effect.never;
              }

              expect(instructions).toContain('Scientific name: "second record"');

              yield* Deferred.succeed(middleBlocked, undefined);

              return yield* Effect.never;
            },
            Effect.ensuring(
              Effect.sync(() => {
                finalized++;
              }),
            ),
          ),
        }),
      );

      const operation = Taxonomy.groupRecordsByTaxa(
        [first, second],
        [expression, middle, expression],
        {
          execution: CollectionExecution.make({ batchSize: 1, concurrency: 2 }),
        },
      );

      const fiber = yield* operation.pipe(
        Effect.provide(layer),
        Effect.tap(() =>
          Effect.sync(() => {
            succeeded = true;
          }),
        ),
        Effect.forkChild,
      );

      yield* Deferred.await(middleBlocked);

      if (mode === "interrupt") yield* Fiber.interrupt(fiber);

      const exit = yield* Fiber.await(fiber);
      const cause = Exit.getCause(exit).pipe(Option.getOrThrow);

      if (mode === "failure") {
        expect(cause.reasons).toHaveLength(1);
        expect(Cause.findErrorOption(cause).pipe(Option.getOrThrow)).toBe(failure);
      } else expect(Cause.hasInterruptsOnly(cause)).toBe(true);

      expect(succeeded).toBe(false);
      expect(seen).toEqual(["before", "before", "middle", "middle"]);
      expect(attempts).toBe(4);
      expect(finalized).toBe(4);

      const freshName = TaxonName.make('after "fresh"');
      // Caller-owned mutation must be observed by fresh preparation on rerun.
      targetRecord.scientificName = freshName;

      const freshSeen: string[] = [];

      const freshLayer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: Effect.fnUntraced(function* ({ state, decisions }) {
            const {
              nodes: [node],
            } = yield* Schema.decodeUnknownEffect(namedTargetState)(state);

            freshSeen.push(node.record.scientificName);

            const question = firstClassificationQuestion(decisions);

            const { criteria } = yield* Schema.decodeUnknownEffect(
              Schema.Struct({ criteria: Schema.Struct({ multipleTarget0: Schema.String }) }),
            )(question);

            expect(criteria.multipleTarget0).toContain("Target taxon node 0 ");

            return response(["multipleTarget0"]);
          }, Effect.orDie),
        }),
      );

      const fresh = yield* operation.pipe(Effect.provide(freshLayer));

      expect(freshSeen).toEqual([freshName, freshName, "middle", "middle", freshName, freshName]);
      expect(Array.map(fresh.groups, (group) => group.target)).toEqual([
        expression,
        middle,
        expression,
      ]);

      const firstGroup = Array.head(fresh.groups).pipe(Option.getOrThrow);
      const middleGroup = Array.get(fresh.groups, 1).pipe(Option.getOrThrow);
      const repeatedGroup = Array.get(fresh.groups, 2).pipe(Option.getOrThrow);

      expect(firstGroup.target).toBe(expression);
      expect(middleGroup.target).toBe(middle);
      expect(repeatedGroup.target).toBe(expression);

      expect(Array.map(fresh.groups, (group) => group.partition)).toEqual([
        {
          Member: [],
          NotMember: [],
          MixedMembership: [],
          Undetermined: [],
          MultipleTaxaInTarget: [
            { record: first, target: expression },
            { record: second, target: expression },
          ],
        },
        {
          Member: [],
          NotMember: [],
          MixedMembership: [],
          Undetermined: [],
          MultipleTaxaInTarget: [
            { record: first, target: TaxonSet.of(TaxonName.make("middle")) },
            { record: second, target: TaxonSet.of(TaxonName.make("middle")) },
          ],
        },
        {
          Member: [],
          NotMember: [],
          MixedMembership: [],
          Undetermined: [],
          MultipleTaxaInTarget: [
            { record: first, target: expression },
            { record: second, target: expression },
          ],
        },
      ]);

      for (const group of fresh.groups) {
        const firstDiagnosis = Array.head(group.partition.MultipleTaxaInTarget).pipe(
          Option.getOrThrow,
        );

        const secondDiagnosis = Array.get(group.partition.MultipleTaxaInTarget, 1).pipe(
          Option.getOrThrow,
        );

        expect(firstDiagnosis.record).toBe(first);
        expect(secondDiagnosis.record).toBe(second);
      }

      expect(firstGroup.partition).not.toBe(repeatedGroup.partition);

      expect(seen).toEqual(["before", "before", "middle", "middle"]);
      expect(attempts).toBe(4);
      expect(finalized).toBe(4);
    }),
);
