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
  Layer,
  Option,
  Result,
  Schema,
  Struct,
  pipe,
} from "effect";
import { AiError, DecisionModel } from "effect/ai";
import {
  AcceptancePolicy,
  Errors,
  RecordLabel,
  TaxonId,
  TaxonomicRecord,
  TaxonName,
  Taxonomy,
  TaxonomyHint,
  TaxonSet,
  TaxonIdentityJudgment,
  TaxonContainmentJudgment,
  TaxonMembershipJudgment,
} from "../src/index.ts";
import * as TestJson from "./Json.ts";

const ProviderAnswers = Data.taggedEnum<DecisionModel.ProviderClassifyAnswer>();

const ClassificationQuestion = Schema.TaggedStruct("Classify", {
  instructions: Schema.String,
  criteria: Schema.optional(Schema.Unknown),
});

it.effect("supplies direct hints to identity comparisons without changing uncertainty", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        expect(state).toBeNull();

        const ExpectedDecisions = Schema.Struct({
          identity: Schema.Struct({
            instructions: Schema.String.check(Schema.isPattern(/A contextual prior/u)),
          }),
        });

        const matchesExpectedDecisions = Schema.is(ExpectedDecisions);

        expect(decisions).toSatisfy(matchesExpectedDecisions);

        return Effect.succeed({
          answers: {
            identity: ProviderAnswers.Classify({
              label: "undetermined",
              probabilities: {
                same: 0,
                different: 0,
                undetermined: 1,
                multipleLeft: 0,
                multipleRight: 0,
                multipleBoth: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const result = yield* Taxonomy.sameTaxon(TaxonName.make("A"), TaxonName.make("B"), {
      hints: [TaxonomyHint.make("A contextual prior")],
    });

    expect(result).toSatisfy(TaxonIdentityJudgment.guards.Undetermined);
  }).pipe(Effect.provide(layer));
});

// Canned transport answers test library contracts, not biological accuracy.
const containmentProbabilities = {
  equal: 0,
  properSubset: 0,
  properSuperset: 0,
  partialOverlap: 0,
  disjoint: 0,
  bothEmpty: 0,
  leftEmpty: 0,
  rightEmpty: 0,
  undetermined: 0,
  multipleLeft: 0,
  multipleRight: 0,
  multipleBoth: 0,
};

it.effect("retains non-containment when the kind of non-containment is uncertain", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: {
            containment: ProviderAnswers.Classify({
              label: "partialOverlap",
              probabilities: {
                equal: 0.1,
                properSubset: 0,
                properSuperset: 0,
                partialOverlap: 0.45,
                disjoint: 0.4,
                bothEmpty: 0,
                leftEmpty: 0,
                rightEmpty: 0,
                undetermined: 0.05,
                multipleLeft: 0,
                multipleRight: 0,
                multipleBoth: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

  return Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(
      TaxonName.make("Quercus robur and Acer saccharum"),
      TaxonName.make("Quercus"),
    );

    expect(containment).toSatisfy(TaxonContainmentJudgment.guards.NotContained);
  }).pipe(Effect.provide(layer));
});

it.effect.each(["left", "right"] as const)(
  "preserves asymmetric escaped identity and %s diagnosis",
  (side) => {
    const left = TaxonName.make('Oak\n"A"');
    const right = TaxonName.make("Beech\\B");
    const label = side === "left" ? "multipleLeft" : "multipleRight";

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          expect(state).toBeNull();

          const { identity } = Schema.decodeUnknownSync(
            Schema.Struct({ identity: Schema.Unknown }),
            {
              onExcessProperty: "error",
            },
          )(decisions);

          const question = Schema.decodeUnknownSync(ClassificationQuestion)(identity);

          expect(question.instructions).toContain(
            'Left taxon:\nScientific name: "Oak\\n\\\"A\\\""\nRight taxon:\nScientific name: "Beech\\\\B"',
          );
          expect(Schema.is(Schema.Struct({ same: Schema.String }))(question.criteria)).toBe(true);

          return Effect.succeed({
            answers: {
              identity: ProviderAnswers.Classify({
                label,
                probabilities: {
                  same: 0,
                  different: 0,
                  undetermined: 0,
                  multipleLeft: 0,
                  multipleRight: 0,
                  multipleBoth: 0,
                  [label]: 1,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const identity = yield* Taxonomy.sameTaxon(left, right);
      expect(identity).toEqual(TaxonIdentityJudgment.cases.MultipleTaxa.make({ side }));
    }).pipe(Effect.provide(layer));
  },
);

it.effect("asks one identity question with quoted names and null state", () => {
  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        calls++;
        expect(state).toBeNull();

        const { identity } = Schema.decodeUnknownSync(Schema.Struct({ identity: Schema.Unknown }), {
          onExcessProperty: "error",
        })(decisions);

        const question = Schema.decodeUnknownSync(ClassificationQuestion)(identity);

        expect(question.instructions).toContain(
          'Left taxon:\nScientific name: "Oak\\n\\\"A\\\""\nRight taxon:\nScientific name: "Oak\\n\\\"A\\\""',
        );

        return Effect.succeed({
          answers: {
            identity: ProviderAnswers.Classify({
              label: "same",
              probabilities: {
                same: 1,
                different: 0,
                undetermined: 0,
                multipleLeft: 0,
                multipleRight: 0,
                multipleBoth: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const name = TaxonName.make('Oak\n"A"');
    const identity = yield* Taxonomy.sameTaxon(name, name);
    expect(identity).toSatisfy(TaxonIdentityJudgment.guards.SameTaxon);
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  ["equal", TaxonContainmentJudgment.cases.Contained.make({})],
  ["properSubset", TaxonContainmentJudgment.cases.Contained.make({})],
  ["properSuperset", TaxonContainmentJudgment.cases.PartlyContained.make({})],
  ["partialOverlap", TaxonContainmentJudgment.cases.PartlyContained.make({})],
  ["disjoint", TaxonContainmentJudgment.cases.Disjoint.make({})],
  ["bothEmpty", TaxonContainmentJudgment.cases.Contained.make({})],
  ["leftEmpty", TaxonContainmentJudgment.cases.Contained.make({})],
  ["rightEmpty", TaxonContainmentJudgment.cases.Disjoint.make({})],
  ["multipleLeft", TaxonContainmentJudgment.cases.MultipleTaxa.make({ side: "left" })],
  ["multipleRight", TaxonContainmentJudgment.cases.MultipleTaxa.make({ side: "right" })],
  ["multipleBoth", TaxonContainmentJudgment.cases.MultipleTaxa.make({ side: "both" })],
  ["undetermined", TaxonContainmentJudgment.cases.Undetermined.make({})],
] as const)("maps containment fixture %s to its original side", ([label, expected]) =>
  Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(
      TaxonName.make("inner"),
      TaxonName.make("outer"),
    );

    expect(containment).toEqual(expected);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "containment",
        ProviderAnswers.Classify({
          label,
          probabilities: {
            ...containmentProbabilities,
            [label]: 1,
          },
        }),
      ),
    ),
  ),
);

it.effect("uses projected containment support instead of a nonleading fine selection", () =>
  Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(TaxonName.make("A"), TaxonName.make("B"), {
      policy: AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: 0 }),
    });

    expect(containment).toSatisfy(TaxonContainmentJudgment.guards.Contained);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "containment",
        ProviderAnswers.Classify({
          label: "disjoint",
          probabilities: {
            ...containmentProbabilities,
            equal: 0.6,
            disjoint: 0.4,
          },
        }),
      ),
    ),
  ),
);

it.effect.each([
  {
    behavior: "refines non-selected pooled containment support at the inclusive detail threshold",
    label: "equal",
    probabilities: { equal: 0.1, properSuperset: 0.2, partialOverlap: 0.4, disjoint: 0.3 },
    minimumSupport: 0.6,
    minimumMargin: 0.2,
    expected: "PartlyContained",
  },
  {
    behavior: "retains non-containment when the global detail leader implies containment",
    label: "equal",
    probabilities: { equal: 0.4, partialOverlap: 0.3, disjoint: 0.3 },
    minimumSupport: 0,
    minimumMargin: 0,
    expected: "NotContained",
  },
  {
    behavior: "gates containment detail on a tied pooled parent even with zero thresholds",
    label: "properSubset",
    probabilities: { equal: 0.2, properSubset: 0.3, partialOverlap: 0.5 },
    minimumSupport: 0,
    minimumMargin: 0,
    expected: "Undetermined",
  },
] as const)("$behavior", ({ label, probabilities, minimumSupport, minimumMargin, expected }) =>
  Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(TaxonName.make("A"), TaxonName.make("B"), {
      policy: AcceptancePolicy.make({ minimumSupport, minimumMargin }),
    });

    expect(containment).toSatisfy(TaxonContainmentJudgment.guards[expected]);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "containment",
        ProviderAnswers.Classify({
          label,
          probabilities: { ...containmentProbabilities, ...probabilities },
        }),
      ),
    ),
  ),
);

it.effect.each([
  ["accepts relaxed thresholds", 0, 0, "Contained"],
  ["rejects insufficient support", 0.875, 0, "Undetermined"],
  ["rejects insufficient margin", 0, 0.625, "Undetermined"],
] as const)("threads containment policy: %s", ([_case, minimumSupport, minimumMargin, tag]) =>
  Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(TaxonName.make("A"), TaxonName.make("B"), {
      policy: AcceptancePolicy.make({ minimumSupport, minimumMargin }),
    });

    expect(containment).toSatisfy(TaxonContainmentJudgment.guards[tag]);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "containment",
        ProviderAnswers.Classify({
          label: "equal",
          probabilities: {
            ...containmentProbabilities,
            equal: 0.75,
            disjoint: 0.25,
          },
        }),
      ),
    ),
  ),
);

it.effect.each([
  ["notMember", TaxonMembershipJudgment.cases.NotMember.make({})],
  ["mixed", TaxonMembershipJudgment.cases.MixedMembership.make({})],
  ["undetermined", TaxonMembershipJudgment.cases.Undetermined.make({})],
  [
    "multipleTarget0",
    TaxonMembershipJudgment.cases.MultipleTaxaInTarget.make({
      target: TaxonSet.of(TaxonName.make("A and B")),
    }),
  ],
] as const)("maps whole-record membership fixture %s", ([label, expected]) =>
  Effect.gen(function* () {
    const result = yield* Taxonomy.recordBelongsTo(
      RecordLabel.make("Pooled subjects"),
      TaxonName.make("A and B"),
    );

    expect(result).toEqual(expected);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "record0",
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
        }),
      ),
    ),
  ),
);

it.effect(
  "enumerates unique target nodes in DFS order and returns the original selected node",
  () => {
    const first = TaxonName.make('A "quoted"');
    const second = TaxonName.make("B");
    const third = TaxonName.make("b");
    const a = TaxonSet.of(first);
    const duplicate = TaxonSet.of(first);
    const last = TaxonSet.of(third);

    const target = TaxonSet.difference(
      TaxonSet.union(a, TaxonSet.intersection(TaxonSet.of(second), a)),
      TaxonSet.union(duplicate, last),
    );

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          // This independent wire fixture checks operation kinds as well as graph topology.
          expect(state).toEqual(
            TestJson.decodeSync(`{
            "nodes": [
              { "_tag": "Difference", "left": 1, "right": 2 },
              { "_tag": "Union", "operands": [3, 4] },
              { "_tag": "Union", "operands": [5, 6] },
              { "_tag": "Taxon", "record": { "scientificName": "A \\"quoted\\"" } },
              { "_tag": "Intersection", "operands": [7, 3] },
              { "_tag": "Taxon", "record": { "scientificName": "A \\"quoted\\"" } },
              { "_tag": "Taxon", "record": { "scientificName": "b" } },
              { "_tag": "Taxon", "record": { "scientificName": "B" } }
            ],
            "target": 0
          }`),
          );

          if (
            !Schema.is(
              Schema.Struct({
                record0: Schema.TaggedStruct("Classify", { criteria: Schema.Unknown }),
              }),
            )(decisions)
          )
            return Effect.die("Expected classification");

          const stringMatcher: unknown = expect.any(String);
          const node3: unknown = expect.stringContaining("Target taxon node 3 ");
          const node7: unknown = expect.stringContaining("Target taxon node 7 ");
          const node5: unknown = expect.stringContaining("Target taxon node 5 ");
          const node6: unknown = expect.stringContaining("Target taxon node 6 ");

          expect(decisions.record0.criteria).toStrictEqual({
            member: stringMatcher,
            notMember: stringMatcher,
            mixed: stringMatcher,
            undetermined: stringMatcher,
            multipleTarget0: node3,
            multipleTarget1: node7,
            multipleTarget2: node5,
            multipleTarget3: node6,
          });

          return Effect.succeed({
            answers: {
              record0: ProviderAnswers.Classify({
                label: "multipleTarget2",
                probabilities: {
                  member: 0,
                  notMember: 0,
                  mixed: 0,
                  undetermined: 0,
                  multipleTarget0: 0,
                  multipleTarget1: 0,
                  multipleTarget2: 1,
                  multipleTarget3: 0,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* Taxonomy.recordBelongsTo(RecordLabel.make("record"), target);

      if (!TaxonMembershipJudgment.guards.MultipleTaxaInTarget(result))
        throw new Error("Expected clarification");

      expect(result.target).toBe(duplicate);
      expect(result.target).not.toBe(a);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "literal Empty membership skips transport and does not validate the other operand",
  () => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({ decide: () => Effect.die("No request expected") }),
    );

    return Effect.gen(function* () {
      // @ts-expect-error Literal Empty does not certify an untyped record.
      const membership = yield* Taxonomy.recordBelongsTo({}, TaxonSet.empty());
      expect(membership).toSatisfy(TaxonMembershipJudgment.guards.NotMember);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a nonliteral zero-name target still asks membership with valid base choices", () => {
  const target = TaxonSet.intersection(TaxonSet.empty(), TaxonSet.empty());

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        // The nonliteral intersection is part of the request's wire contract.
        expect(state).toEqual(
          TestJson.decodeSync(
            '{"nodes":[{"_tag":"Intersection","operands":[1,2]},{"_tag":"Empty"},{"_tag":"Empty"}],"target":0}',
          ),
        );

        if (
          !Schema.is(
            Schema.Struct({
              record0: Schema.TaggedStruct("Classify", { criteria: Schema.Unknown }),
            }),
          )(decisions)
        )
          return Effect.die("Expected classification");

        const stringMatcher: unknown = expect.any(String);

        expect(decisions.record0.criteria).toStrictEqual({
          member: stringMatcher,
          notMember: stringMatcher,
          mixed: stringMatcher,
          undetermined: stringMatcher,
        });

        return Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "notMember",
              probabilities: { member: 0, notMember: 1, mixed: 0, undetermined: 0 },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const membership = yield* Taxonomy.recordBelongsTo(RecordLabel.make("A"), target);
    expect(membership).toSatisfy(TaxonMembershipJudgment.guards.NotMember);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  [
    "tied diagnosis",
    "multipleTarget0",
    { member: 0.5, multipleTarget0: 0.5 },
    0,
    0,
    "Undetermined",
  ],
  ["nonleading selection", "member", { member: 0.4, notMember: 0.6 }, 0, 0, "Undetermined"],
  ["weak mixed", "mixed", { member: 0.3, notMember: 0.3, mixed: 0.4 }, 0.5, 0, "Undetermined"],
  [
    "explicit uncertainty",
    "undetermined",
    { member: 0.9, undetermined: 0.1 },
    0,
    0,
    "Undetermined",
  ],
  ["decimal margin", "mixed", { mixed: 0.6, member: 0.4 }, 0.6, 0.2, "MixedMembership"],
  ["exact support", "mixed", { mixed: 0.6, member: 0.4 }, 0.6000000000000001, 0, "Undetermined"],
  ["beyond epsilon", "mixed", { mixed: 0.6, member: 0.4 }, 0.6, 0.2000000000000003, "Undetermined"],
] as const)(
  "applies singleton membership policy: %s",
  ([_case, label, probabilities, minimumSupport, minimumMargin, tag]) =>
    Effect.gen(function* () {
      const membership = yield* Taxonomy.recordBelongsTo(
        RecordLabel.make("A"),
        TaxonName.make("B"),
        {
          policy: AcceptancePolicy.make({ minimumSupport, minimumMargin }),
        },
      );

      expect(membership).toSatisfy(TaxonMembershipJudgment.guards[tag]);
    }).pipe(
      Effect.provide(
        scalarLayer(
          "record0",
          ProviderAnswers.Classify({
            label,
            probabilities: pipe(
              { member: 0, notMember: 0, mixed: 0, undetermined: 0, multipleTarget0: 0 },
              Struct.assign(probabilities),
            ),
          }),
        ),
      ),
    ),
);

it.effect("includes a later target clarification in singleton membership's margin", () =>
  Effect.gen(function* () {
    const target = TaxonSet.union(
      TaxonSet.of(TaxonName.make("A")),
      TaxonSet.of(TaxonName.make("B")),
    );

    const membership = yield* Taxonomy.recordBelongsTo(RecordLabel.make("subject"), target, {
      policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.3 }),
    });

    expect(membership).toSatisfy(TaxonMembershipJudgment.guards.Undetermined);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "record0",
        ProviderAnswers.Classify({
          label: "member",
          probabilities: {
            member: 0.6,
            notMember: 0,
            mixed: 0,
            undetermined: 0,
            multipleTarget0: 0,
            multipleTarget1: 0.4,
          },
        }),
      ),
    ),
  ),
);

it.effect(
  "constructs fresh scalar and membership requests for repeated interleaved executions",
  () => {
    const seen: unknown[] = [];

    const identityCriteria = Schema.Struct({
      same: Schema.String,
      different: Schema.String,
      undetermined: Schema.String,
      multipleLeft: Schema.String,
      multipleRight: Schema.String,
      multipleBoth: Schema.String,
    });

    const singleCriteria = Schema.Struct({
      member: Schema.String,
      notMember: Schema.String,
      mixed: Schema.String,
      undetermined: Schema.String,
      multipleTarget0: Schema.String,
    });

    const unionCriteria = Schema.Struct({
      ...singleCriteria.fields,
      multipleTarget1: Schema.String,
    });

    const singleState = TestJson.decodeSync(
      '{"nodes":[{"_tag":"Taxon","record":{"scientificName":"target1"}}],"target":0}',
    );

    const unionState = TestJson.decodeSync(`{
      "nodes": [
        { "_tag": "Union", "operands": [1, 2] },
        { "_tag": "Taxon", "record": { "scientificName": "target2" } },
        { "_tag": "Taxon", "record": { "scientificName": "target3" } }
      ],
      "target": 0
    }`);

    const fixtures = [
      {
        matches: Schema.is(Schema.Null),
        state: null,
        decisions: Schema.Struct({
          identity: Schema.TaggedStruct("Classify", {
            instructions: Schema.String,
            criteria: identityCriteria,
          }),
        }),
        answers: {
          identity: ProviderAnswers.Classify({
            label: "undetermined",
            probabilities: {
              same: 0,
              different: 0,
              undetermined: 1,
              multipleLeft: 0,
              multipleRight: 0,
              multipleBoth: 0,
            },
          }),
        },
      },
      {
        matches: Schema.is(
          Schema.Struct({
            nodes: Schema.Tuple([Schema.TaggedStruct("Taxon", {})]),
          }),
        ),
        state: singleState,
        decisions: Schema.Struct({
          record0: Schema.TaggedStruct("Classify", {
            instructions: Schema.String,
            criteria: singleCriteria,
          }),
        }),
        answers: {
          record0: ProviderAnswers.Classify({
            label: "undetermined",
            probabilities: {
              member: 0,
              notMember: 0,
              mixed: 0,
              undetermined: 1,
              multipleTarget0: 0,
            },
          }),
        },
      },
      {
        matches: Schema.is(
          Schema.Struct({
            nodes: Schema.Tuple([
              Schema.TaggedStruct("Union", {}),
              Schema.TaggedStruct("Taxon", {}),
              Schema.TaggedStruct("Taxon", {}),
            ]),
          }),
        ),
        state: unionState,
        decisions: Schema.Struct({
          record0: Schema.TaggedStruct("Classify", {
            instructions: Schema.String,
            criteria: unionCriteria,
          }),
        }),
        answers: {
          record0: ProviderAnswers.Classify({
            label: "undetermined",
            probabilities: {
              member: 0,
              notMember: 0,
              mixed: 0,
              undetermined: 1,
              multipleTarget0: 0,
              multipleTarget1: 0,
            },
          }),
        },
      },
    ];

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          seen.push(state);

          const fixture = Option.getOrThrow(Array.findFirst(fixtures, (row) => row.matches(state)));
          expect(state).toEqual(fixture.state);
          Schema.decodeUnknownSync(fixture.decisions, { onExcessProperty: "error" })(decisions);

          return Effect.succeed({
            answers: fixture.answers,
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    const first = Taxonomy.recordBelongsTo(RecordLabel.make("A"), TaxonName.make("target1"));

    const second = Taxonomy.recordBelongsTo(
      RecordLabel.make("B"),
      TaxonSet.union(
        TaxonSet.of(TaxonName.make("target2")),
        TaxonSet.of(TaxonName.make("target3")),
      ),
    );

    return Effect.gen(function* () {
      const scalarIdentity = Taxonomy.sameTaxon(TaxonName.make("C"), TaxonName.make("D"));
      yield* Effect.all([first, second, scalarIdentity], { concurrency: 3 });
      yield* first;
      expect(seen).toHaveLength(4);

      const singleTaxonStates = Array.filter(
        seen,
        Schema.is(
          Schema.Struct({
            nodes: Schema.Tuple([Schema.TaggedStruct("Taxon", {})]),
          }),
        ),
      );

      expect(singleTaxonStates).toEqual([singleState, singleState]);
      expect(seen).toEqual(expect.arrayContaining([singleState, unionState, null]));
    }).pipe(Effect.provide(layer));
  },
);

const nameA = TaxonName.make("A");

const nameB = TaxonName.make("B");

const recordA = RecordLabel.make("A");

type Judgment = TaxonIdentityJudgment | TaxonContainmentJudgment | TaxonMembershipJudgment;

const modelOperations: readonly (readonly [
  string,
  () => Effect.Effect<Judgment, Errors.TaxonomyError, DecisionModel.DecisionModel>,
])[] = [
  ["identity", () => Taxonomy.sameTaxon(nameA, nameB)],
  ["containment", () => Taxonomy.taxonWithin(nameA, nameB)],
  ["record0", () => Taxonomy.recordBelongsTo(recordA, nameB)],
];

it.effect(
  "gates Effect-rescaled scalar and membership answers, ignoring optional confidence",
  () => {
    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        probabilityPrecision: 1,
        decide: ({ decisions }) => {
          const identityRequest = Schema.decodeUnknownResult(
            Schema.Struct({ identity: ClassificationQuestion }),
            { onExcessProperty: "error" },
          )(decisions);

          if (Result.isSuccess(identityRequest)) {
            return Effect.succeed({
              answers: {
                identity: ProviderAnswers.Classify({
                  label: "same",
                  confidence: 0,
                  probabilities: {
                    same: 0.6,
                    different: 0.3,
                    undetermined: 0,
                    multipleLeft: 0,
                    multipleRight: 0,
                    multipleBoth: 0,
                  },
                }),
              },
              usage: { inputTokens: undefined, outputTokens: undefined },
            });
          }

          Schema.decodeUnknownSync(Schema.Struct({ record0: ClassificationQuestion }), {
            onExcessProperty: "error",
          })(decisions);

          return Effect.succeed({
            answers: {
              record0: ProviderAnswers.Classify({
                label: "mixed",
                confidence: 0,
                probabilities: {
                  member: 0.3,
                  notMember: 0,
                  mixed: 0.6,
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
      const policy = AcceptancePolicy.make({ minimumSupport: 0.65, minimumMargin: 0.3 });
      const identity = yield* Taxonomy.sameTaxon(nameA, nameB, { policy });
      expect(identity).toSatisfy(TaxonIdentityJudgment.guards.SameTaxon);

      const membership = yield* Taxonomy.recordBelongsTo(recordA, nameB, { policy });
      expect(membership).toSatisfy(TaxonMembershipJudgment.guards.MixedMembership);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "maps invalid original scalar and membership inputs before presentation or transport",
  () => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.die("No request expected");
        },
      }),
    );

    return Effect.gen(function* () {
      const differenceWithoutRight = Schema.TaggedStruct("Difference", { left: Schema.Unknown });
      const malformedTarget = differenceWithoutRight.make({ left: TaxonSet.of(nameA) });

      const requests: readonly Effect.Effect<
        Judgment,
        Errors.TaxonomyError,
        DecisionModel.DecisionModel
      >[] = [
        // @ts-expect-error Untyped caller with blank name.
        Taxonomy.sameTaxon(" ", nameB),
        // @ts-expect-error Untyped caller with invalid outer name.
        Taxonomy.taxonWithin(nameA, 17),
        // @ts-expect-error Untyped caller with missing record facts.
        Taxonomy.recordBelongsTo({}, nameB),
        // @ts-expect-error Untyped caller with invalid target name.
        Taxonomy.recordBelongsTo(recordA, " "),
        // @ts-expect-error Untyped caller with malformed recursive target.
        Taxonomy.recordBelongsTo(recordA, malformedTarget),
      ];

      for (const request of requests) {
        const error = yield* Effect.flip(request);
        assert(error instanceof Errors.InvalidInput);
        expect(error.cause).toSatisfy(Schema.isSchemaError);
      }

      expect(calls).toBe(0);
    }).pipe(Effect.provide(layer));
  },
);

it.effect.each(modelOperations)("preserves provider failure for %s", ([_key, operation]) => {
  const reason = new AiError.UnknownError({ description: "fixture failure" });

  const failure = AiError.make({
    module: "TestProvider",
    method: "decide",
    reason,
  });

  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () => {
        calls++;

        return Effect.fail(failure);
      },
    }),
  );

  return Effect.gen(function* () {
    const error = yield* Effect.flip(operation());
    expect(error).toBe(failure);
    expect(Schema.is(Errors.TaxonomyError)(error)).toBe(true);
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

for (const [key, operation] of modelOperations) {
  it.effect(`rejects a missing ${key} answer`, () =>
    Effect.gen(function* () {
      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: () =>
            Effect.succeed({
              answers: {},
              usage: { inputTokens: undefined, outputTokens: undefined },
            }),
        }),
      );

      const error = yield* Effect.flip(operation().pipe(Effect.provide(layer)));
      assert(AiError.isAiError(error));
      expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
    }),
  );
}

it.effect.each(modelOperations)(
  "preserves interruption without retry for %s",
  ([_key, operation]) =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let calls = 0;

      const layer = Layer.effect(
        DecisionModel.DecisionModel,
        DecisionModel.make({
          decide: () => {
            calls++;

            return Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
          },
        }),
      );

      const fiber = yield* operation().pipe(Effect.provide(layer), Effect.forkChild);
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.getCause(exit).pipe(Option.getOrThrow, Cause.hasInterruptsOnly)).toBe(true);
      expect(calls).toBe(1);
    }),
);

it.effect.each(modelOperations)("preserves a provider defect for %s", ([_key, operation]) => {
  const defect = new Error("Provider transport defect fixture");
  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () => {
        calls++;

        return Effect.die(defect);
      },
    }),
  );

  return Effect.gen(function* () {
    const exit = yield* Effect.exit(operation());
    expect(Exit.isFailure(exit)).toBe(true);
    const cause = Exit.getCause(exit).pipe(Option.getOrThrow);
    expect(cause.reasons).toHaveLength(1);
    const actualDefect = Cause.findDefect(cause).pipe(Result.getOrThrow);
    expect(actualDefect).toEqual(defect);
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect("provides shared target once and record facts once in singleton membership", () => {
  let calls = 0;

  const record = TaxonomicRecord.make({
    label: RecordLabel.make('Voucher "A"\nline'),
    scientificName: TaxonName.make("Quercus robur"),
    taxonId: TaxonId.make({ taxonomy: "local", id: "17", release: "2026" }),
  });

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        calls++;
        expect(state).toHaveProperty("target", 0);
        expect(state).toHaveProperty("nodes.length", 1);
        expect(state).toHaveProperty("nodes.0.record", { scientificName: "Quercus" });
        const anyDecision: unknown = expect.anything();

        expect(decisions).toStrictEqual({ record0: anyDecision });

        if (
          !Schema.is(
            Schema.Struct({
              record0: Schema.TaggedStruct("Classify", {
                instructions: Schema.String,
                criteria: Schema.Unknown,
              }),
            }),
          )(decisions)
        )
          return Effect.die("Expected classification");
        const instructions = decisions.record0.instructions;
        expect(instructions).toContain(
          'Record label: "Voucher \\"A\\"\\nline"\nScientific name: "Quercus robur"\nTaxonomy: "local"\nTaxon ID: "17"\nTaxonomy release: "2026"',
        );
        const stringMatcher: unknown = expect.any(String);
        const node0: unknown = expect.stringContaining("Target taxon node 0 ");

        expect(decisions.record0.criteria).toStrictEqual({
          member: stringMatcher,
          notMember: stringMatcher,
          mixed: stringMatcher,
          undetermined: stringMatcher,
          multipleTarget0: node0,
        });

        for (const field of [
          "Record label",
          "Scientific name",
          "Taxonomy",
          "Taxon ID",
          "Taxonomy release",
        ]) {
          expect(instructions.split(`${field}:`), field).toHaveLength(2);
        }

        return Effect.succeed({
          answers: {
            record0: ProviderAnswers.Classify({
              label: "member",
              probabilities: {
                member: 1,
                notMember: 0,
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
    const membership = yield* Taxonomy.recordBelongsTo(record, TaxonName.make("Quercus"));
    expect(membership).toSatisfy(TaxonMembershipJudgment.guards.Member);
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

const scalarLayer = (
  key: "identity" | "containment" | "record0",
  answer: DecisionModel.ProviderClassifyAnswer,
) =>
  Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: { [key]: answer },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

it.effect.each([
  ["different", TaxonIdentityJudgment.cases.DifferentTaxa.make({})],
  ["multipleBoth", TaxonIdentityJudgment.cases.MultipleTaxa.make({ side: "both" })],
  ["undetermined", TaxonIdentityJudgment.cases.Undetermined.make({})],
] as const)("maps the selected identity fixture %s", ([label, expected]) =>
  Effect.gen(function* () {
    const identity = yield* Taxonomy.sameTaxon(TaxonName.make("A"), TaxonName.make("B"));
    expect(identity).toEqual(expected);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "identity",
        ProviderAnswers.Classify({
          label,
          probabilities: {
            same: 0,
            different: 0,
            multipleLeft: 0,
            multipleRight: 0,
            multipleBoth: 0,
            undetermined: 0,
            [label]: 1,
          },
        }),
      ),
    ),
  ),
);

it.effect.each([
  ["weak", "same", { same: 0.4, different: 0.3, undetermined: 0.3 }, undefined],
  [
    "tie",
    "same",
    { same: 0.5, different: 0.5, undetermined: 0 },
    AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: 0 }),
  ],
  [
    "nonleader",
    "multipleLeft",
    { same: 0.6, multipleLeft: 0.4 },
    AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: 0 }),
  ],
  ["explicit uncertainty", "undetermined", { same: 0.9, undetermined: 0.1 }, undefined],
  [
    "clarification competes with an ordinary identity answer's margin",
    "same",
    { same: 0.6, multipleBoth: 0.4 },
    AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.3 }),
  ],
  [
    "diagnosis sides tie",
    "multipleLeft",
    { multipleLeft: 0.5, multipleRight: 0.5 },
    AcceptancePolicy.make({ minimumSupport: 0, minimumMargin: 0 }),
  ],
  [
    "support stays exact",
    "same",
    { same: 0.6, different: 0.4 },
    AcceptancePolicy.make({ minimumSupport: 0.6000000000000001, minimumMargin: 0 }),
  ],
  [
    "margin beyond epsilon",
    "multipleBoth",
    { multipleBoth: 0.6, same: 0.4 },
    AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.2000000000000003 }),
  ],
] as const)("abstains for identity %s", ([_case, label, probabilities, policy]) =>
  Effect.gen(function* () {
    const identity = yield* Taxonomy.sameTaxon(
      TaxonName.make("A"),
      TaxonName.make("B"),
      Option.match(Option.fromUndefinedOr(policy), {
        onNone: () => ({}),
        onSome: (policy) => ({ policy }),
      }),
    );

    expect(identity).toSatisfy(TaxonIdentityJudgment.guards.Undetermined);
  }).pipe(
    Effect.provide(
      scalarLayer(
        "identity",
        ProviderAnswers.Classify({
          label,
          probabilities: pipe(
            {
              same: 0,
              different: 0,
              undetermined: 0,
              multipleLeft: 0,
              multipleRight: 0,
              multipleBoth: 0,
            },
            Struct.assign(probabilities),
          ),
        }),
      ),
    ),
  ),
);

it.effect("accepts inclusive support and decimal margin for a selected diagnosis", () =>
  Effect.gen(function* () {
    const identity = yield* Taxonomy.sameTaxon(TaxonName.make("A"), TaxonName.make("B"), {
      policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.2 }),
    });

    expect(identity).toEqual(TaxonIdentityJudgment.cases.MultipleTaxa.make({ side: "right" }));
  }).pipe(
    Effect.provide(
      scalarLayer(
        "identity",
        ProviderAnswers.Classify({
          label: "multipleRight",
          probabilities: {
            same: 0.4,
            different: 0,
            undetermined: 0,
            multipleLeft: 0,
            multipleRight: 0.6,
            multipleBoth: 0,
          },
        }),
      ),
    ),
  ),
);

it.effect("asks the direct containment question with original left = inner", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        expect(state).toBeNull();

        const { containment } = Schema.decodeUnknownSync(
          Schema.Struct({ containment: Schema.Unknown }),
          { onExcessProperty: "error" },
        )(decisions);

        const question = Schema.decodeUnknownSync(ClassificationQuestion)(containment);

        expect(question.instructions).toContain(
          'Left (inner) taxon:\nScientific name: "A"\nRight (outer) taxon:\nScientific name: "B"',
        );
        expect(
          Schema.is(
            Schema.Struct({
              equal: Schema.String,
              partialOverlap: Schema.String,
              disjoint: Schema.String,
            }),
          )(question.criteria),
        ).toBe(true);

        return Effect.succeed({
          answers: {
            containment: ProviderAnswers.Classify({
              label: "equal",
              probabilities: {
                ...containmentProbabilities,
                equal: 1,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const containment = yield* Taxonomy.taxonWithin(TaxonName.make("A"), TaxonName.make("B"));
    expect(containment).toSatisfy(TaxonContainmentJudgment.guards.Contained);
  }).pipe(Effect.provide(layer));
});
