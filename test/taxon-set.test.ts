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
  Iterable,
  Layer,
  MutableRef,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { AiError, DecisionModel } from "effect/ai";
import {
  AcceptancePolicy,
  Errors,
  TaxonName,
  TaxonSet,
  TaxonSetRelationJudgment,
} from "../src/index.ts";
import { taxonSetSchema } from "../src/schemas.ts";
import * as TestJson from "./Json.ts";

const ProviderAnswers = Data.taggedEnum<DecisionModel.ProviderClassifyAnswer>();

function relationQuestion(decisions: unknown) {
  const { relation } = Schema.decodeUnknownSync(Schema.Struct({ relation: Schema.Unknown }), {
    onExcessProperty: "error",
  })(decisions);

  const classification = Schema.TaggedStruct("Classify", {
    instructions: Schema.String,
    criteria: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  });

  return Schema.decodeUnknownSync(classification)(relation);
}

it("constructs an empty set from an empty collection", () => {
  const first = TaxonSet.unionAll([]);
  const second = TaxonSet.unionAll([]);
  expect(first).toSatisfy(taxonSetSchema.guards.Empty);
  expect(second).not.toBe(first);
});

it("returns the original set for a singleton collection", () => {
  const oak = TaxonSet.of(TaxonName.make("Quercus"));
  expect(TaxonSet.unionAll([oak])).toBe(oak);
});

it("constructs one union retaining operand order, repetitions and supplied subtrees", () => {
  const record = {
    scientificName: TaxonName.make("Quercus"),
    abundance: 7,
    metadata: { sample: "A17", notes: [null, "caller"] },
  };

  const oak = TaxonSet.of(record);
  const beech = TaxonSet.of(TaxonName.make("Fagus"));
  const nested = TaxonSet.union(oak, beech);
  const none = TaxonSet.empty();
  const result = TaxonSet.unionAll([nested, oak, none, oak]);
  assert(taxonSetSchema.guards.Union(result));
  expect(result.operands).toHaveLength(4);
  expect(result.operands[0]).toBe(nested);
  expect(result.operands[1]).toBe(oak);
  expect(result.operands[2]).toBe(none);
  expect(result.operands[3]).toBe(oak);
  expect(oak.record).toBe(record);
});

it("captures a collection without retaining its mutable operand array", () => {
  const oak = TaxonSet.of(TaxonName.make("Quercus"));
  const beech = TaxonSet.of(TaxonName.make("Fagus"));
  const inputs = [oak, beech];
  const first = TaxonSet.unionAll(inputs);
  const second = TaxonSet.unionAll(inputs);
  inputs[0] = beech;
  inputs.push(oak);
  expect(first).not.toBe(second);

  if (!taxonSetSchema.guards.Union(first) || !taxonSetSchema.guards.Union(second))
    throw new Error("Expected unions");
  expect(first.operands).not.toBe(second.operands);
  expect(first.operands).toHaveLength(2);
  expect(first.operands[0]).toBe(oak);
  expect(first.operands[1]).toBe(beech);
});

it("consumes an iterable once while retaining repeated occurrences", () => {
  const oak = TaxonSet.of(TaxonName.make("Quercus"));
  const beech = TaxonSet.of(TaxonName.make("Fagus"));
  let iterations = 0;

  const inputs = {
    *[Symbol.iterator]() {
      iterations++;
      yield oak;
      yield beech;
      yield oak;
    },
  };

  const result = TaxonSet.unionAll(inputs);
  expect(iterations).toBe(1);
  assert(taxonSetSchema.guards.Union(result));
  expect(result.operands).toEqual([oak, beech, oak]);
});

it("serializes ten thousand flat targets without creating a deeply nested expression", () => {
  const inputs = Array.makeBy(10_000, (index) => TaxonSet.of(TaxonName.make(`Target ${index}`)));
  const result = TaxonSet.unionAll(inputs);
  const wire = TestJson.encodeSync(result);
  const document = TestJson.decodeSync(wire);

  if (!Predicate.hasProperty(document, "operands") || !Array.isArray(document.operands))
    throw new Error("Expected serialized union operands");
  expect(document.operands).toHaveLength(10_000);
  expect(document.operands[0]).toHaveProperty("record", { scientificName: "Target 0" });
  expect(document.operands[9_999]).toHaveProperty("record", { scientificName: "Target 9999" });
});

it("preserves syntax with fresh parents and shared readonly children", () => {
  const oak = TaxonSet.of(TaxonName.make("Quercus"));
  const beech = TaxonSet.of(TaxonName.make("Fagus"));
  const first = TaxonSet.union(oak, beech);
  const second = TaxonSet.union(oak, beech);
  expect(first).not.toBe(second);

  assert(taxonSetSchema.guards.Union(first));
  assert(taxonSetSchema.guards.Union(second));
  expect(first.operands).not.toBe(second.operands);
  expect(first.operands[0]).toBe(oak);
  expect(first.operands[1]).toBe(beech);
  const remaining = TaxonSet.difference(first, oak);

  if (!taxonSetSchema.guards.Difference(remaining)) throw new Error("Expected difference");
  expect(remaining.left).toBe(first);
  expect(remaining.right).toBe(oak);
  expect(first.operands).toEqual([oak, beech]);
});

it("preserves literal Empty and derived syntax without normalization", () => {
  const none = TaxonSet.empty();
  expect(none).toSatisfy(taxonSetSchema.guards.Empty);
  expect(TaxonSet.empty()).not.toBe(none);
  const a = TaxonSet.of(TaxonName.make("A"));
  const b = TaxonSet.of(TaxonName.make("B"));
  const intersection = TaxonSet.intersection(a, none);
  const another = TaxonSet.intersection(a, none);

  if (
    !taxonSetSchema.guards.Intersection(intersection) ||
    !taxonSetSchema.guards.Intersection(another)
  )
    throw new Error("Expected intersections");
  expect(intersection.operands).toEqual([a, none]);
  expect(intersection.operands[0]).toBe(a);
  expect(intersection.operands[1]).toBe(none);
  expect(intersection.operands).not.toBe(another.operands);
  expect(intersection).not.toBe(another);
  const complement = TaxonSet.complement(a, b);
  assert(taxonSetSchema.guards.Difference(complement));
  expect(complement.left).toBe(b);
  expect(complement.right).toBe(a);
  const symmetric = TaxonSet.symmetricDifference(a, b);
  assert(taxonSetSchema.guards.Union(symmetric));
  expect(symmetric.operands).toHaveLength(2);
  const [leftOnly, rightOnly] = symmetric.operands;
  assert(taxonSetSchema.guards.Difference(leftOnly));
  assert(taxonSetSchema.guards.Difference(rightOnly));
  expect(leftOnly.left).toBe(a);
  expect(leftOnly.right).toBe(b);
  expect(rightOnly.left).toBe(b);
  expect(rightOnly.right).toBe(a);

  const selfDifference = TaxonSet.difference(a, a);
  assert(taxonSetSchema.guards.Difference(selfDifference));
  expect(selfDifference.left).toBe(a);
  expect(selfDifference.right).toBe(a);

  const inner = TaxonSet.union(a, b);
  const nested = TaxonSet.union(inner, a);
  assert(taxonSetSchema.guards.Union(nested));
  assert(taxonSetSchema.guards.Union(inner));
  expect(inner.operands).toEqual([a, b]);
  expect(nested.operands).toHaveLength(2);
  expect(nested.operands[0]).toBe(inner);
  expect(nested.operands[1]).toBe(a);
});

const operations = [
  ["subset", TaxonSet.isSubsetOf, "Yes", "No", "properSubset", "disjoint"],
  ["proper-subset", TaxonSet.isProperSubsetOf, "Yes", "No", "properSubset", "equal"],
  ["equivalent", TaxonSet.equivalent, "Yes", "No", "equal", "properSubset"],
  ["overlap", TaxonSet.overlaps, "Yes", "No", "partialOverlap", "disjoint"],
  ["disjoint", TaxonSet.disjoint, "No", "Yes", "partialOverlap", "disjoint"],
] as const;

const baseProbabilities = {
  equal: 0,
  properSubset: 0,
  properSuperset: 0,
  partialOverlap: 0,
  disjoint: 0,
  bothEmpty: 0,
  leftEmpty: 0,
  rightEmpty: 0,
  undetermined: 0,
};

const defaultDiagnoses = { multipleLeft0: 0, multipleRight0: 0 };

function relationProbabilities(
  probabilities: Partial<typeof baseProbabilities & typeof defaultDiagnoses>,
  diagnoses: Partial<typeof defaultDiagnoses> = defaultDiagnoses,
) {
  return {
    ...baseProbabilities,
    ...diagnoses,
    ...probabilities,
  };
}

// These transport fixtures are not biological predictions.
it.effect.each(operations)(
  "transports distinct original expression sides for %s",
  ([relation, operation]) => {
    const left = TaxonSet.of(TaxonName.make("A"));
    const right = TaxonSet.of(TaxonName.make("C"));
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          calls++;
          expect(state).toMatchObject({ left: 0, right: 1 });
          expect(state).toHaveProperty("nodes.length", 2);
          expect(state).toHaveProperty("nodes.0.record", { scientificName: "A" });
          expect(state).toHaveProperty("nodes.1.record", { scientificName: "C" });
          relationQuestion(decisions);

          return Effect.succeed({
            answers: {
              relation: ProviderAnswers.Classify({
                label: "multipleRight0",
                probabilities: relationProbabilities({ multipleRight0: 1 }),
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* operation(left, right);

      const expected = TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation,
        side: "right",
        taxon: right,
      });

      expect(result).toEqual(expected);
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "uses collection-built unions in set relations and retains original clarification targets",
  () => {
    const oak = TaxonSet.of(TaxonName.make("Quercus"));
    const beech = TaxonSet.of({ scientificName: TaxonName.make("Fagus"), panelEntry: "B" });
    const birch = TaxonSet.of(TaxonName.make("Betula"));
    const left = TaxonSet.unionAll([oak, beech, oak]);

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          expect(state).toEqual(
            TestJson.decodeSync(`{
            "nodes": [
              { "_tag": "Union", "operands": [1, 2, 1] },
              { "_tag": "Taxon", "record": { "scientificName": "Quercus" } },
              { "_tag": "Taxon", "record": { "scientificName": "Fagus" } },
              { "_tag": "Taxon", "record": { "scientificName": "Betula" } }
            ],
            "left": 0,
            "right": 3
          }`),
          );
          relationQuestion(decisions);

          return Effect.succeed({
            answers: {
              relation: ProviderAnswers.Classify({
                label: "multipleLeft1",
                probabilities: {
                  ...baseProbabilities,
                  multipleLeft0: 0,
                  multipleLeft1: 1,
                  multipleRight0: 0,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* TaxonSet.overlaps(left, birch);

      const expected = TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation: "overlap",
        side: "left",
        taxon: beech,
      });

      expect(result).toEqual(expected);

      if (!TaxonSetRelationJudgment.guards.MultipleTaxaInSet(result))
        throw new Error("Expected clarification");
      expect(result.taxon).toBe(beech);
    }).pipe(Effect.provide(layer));
  },
);

const relationLayer = (answer: DecisionModel.ProviderClassifyAnswer) =>
  Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () =>
        Effect.succeed({
          answers: { relation: answer },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

it.effect.each([
  ["equal", ["Yes", "No", "Yes", "Yes", "No"]],
  ["properSubset", ["Yes", "Yes", "No", "Yes", "No"]],
  ["properSuperset", ["No", "No", "No", "Yes", "No"]],
  ["partialOverlap", ["No", "No", "No", "Yes", "No"]],
  ["disjoint", ["No", "No", "No", "No", "Yes"]],
  ["bothEmpty", ["Yes", "No", "Yes", "No", "Yes"]],
  ["leftEmpty", ["Yes", "Yes", "No", "No", "Yes"]],
  ["rightEmpty", ["No", "No", "No", "No", "Yes"]],
] as const)("projects the model's %s answer for nonliteral expressions", ([label, expected]) =>
  Effect.gen(function* () {
    const left = TaxonSet.union(TaxonSet.of(TaxonName.make("A")), TaxonSet.empty());
    const right = TaxonSet.union(TaxonSet.of(TaxonName.make("B")), TaxonSet.empty());

    for (const [index, [relation, operation]] of operations.entries()) {
      const comparison = yield* operation(left, right);
      const expectedTag = Array.get(expected, index).pipe(Option.getOrThrow);
      expect(comparison).toEqual(TaxonSetRelationJudgment.cases[expectedTag].make({ relation }));
    }
  }).pipe(
    Effect.provide(
      relationLayer(
        ProviderAnswers.Classify({
          label,
          probabilities: relationProbabilities({ [label]: 1 }),
        }),
      ),
    ),
  ),
);

it.effect.each([
  ["Yes", "disjoint", { equal: 0.3, properSubset: 0.3, disjoint: 0.35, undetermined: 0.05 }],
  ["No", "equal", { equal: 0.35, properSuperset: 0.3, partialOverlap: 0.3, undetermined: 0.05 }],
] as const)(
  "accepts grouped subset support for %s despite a different selected label",
  ([expectedTag, label, probabilities]) =>
    Effect.gen(function* () {
      const subset = yield* TaxonSet.isSubsetOf(
        TaxonSet.of(TaxonName.make("A")),
        TaxonSet.of(TaxonName.make("B")),
      );

      expect(subset).toEqual(
        TaxonSetRelationJudgment.cases[expectedTag].make({ relation: "subset" }),
      );
    }).pipe(
      Effect.provide(
        relationLayer(
          ProviderAnswers.Classify({
            label,
            probabilities: relationProbabilities(probabilities),
          }),
        ),
      ),
    ),
);

it.effect("keeps a grouped probability tie unresolved", () =>
  Effect.gen(function* () {
    const subset = yield* TaxonSet.isSubsetOf(
      TaxonSet.of(TaxonName.make("A")),
      TaxonSet.of(TaxonName.make("B")),
    );

    expect(subset).toEqual(
      TaxonSetRelationJudgment.cases.Undetermined.make({ relation: "subset" }),
    );
  }).pipe(
    Effect.provide(
      relationLayer(
        ProviderAnswers.Classify({
          label: "properSuperset",
          probabilities: relationProbabilities({
            equal: 0.1,
            properSubset: 0.2,
            bothEmpty: 0.15,
            leftEmpty: 0.05,
            properSuperset: 0.5,
          }),
        }),
      ),
    ),
  ),
);

it.effect(
  "shares original nodes across roots without merging equal distinct nodes or name locations",
  () => {
    const a = TaxonSet.of(TaxonName.make("A"));
    const left = TaxonSet.union(a, a);
    const duplicate = TaxonSet.of(TaxonName.make("A"));

    const right = TaxonSet.intersection(
      TaxonSet.of(TaxonName.make("B")),
      TaxonSet.difference(left, duplicate),
    );

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          expect(state).toEqual(
            TestJson.decodeSync(`{
            "nodes": [
              { "_tag": "Union", "operands": [1, 1] },
              { "_tag": "Taxon", "record": { "scientificName": "A" } },
              { "_tag": "Intersection", "operands": [3, 4] },
              { "_tag": "Taxon", "record": { "scientificName": "B" } },
              { "_tag": "Difference", "left": 0, "right": 5 },
              { "_tag": "Taxon", "record": { "scientificName": "A" } }
            ],
            "left": 0,
            "right": 2
          }`),
          );

          const question = relationQuestion(decisions);
          const stringMatcher: unknown = expect.any(globalThis.String);
          const rightNode3: unknown = expect.stringContaining("Right taxon node 3 ");
          const rightNode1: unknown = expect.stringContaining("Right taxon node 1 ");
          const rightNode5: unknown = expect.stringContaining("Right taxon node 5 ");

          expect(question.criteria).toStrictEqual({
            equal: stringMatcher,
            properSubset: stringMatcher,
            properSuperset: stringMatcher,
            partialOverlap: stringMatcher,
            disjoint: stringMatcher,
            bothEmpty: stringMatcher,
            leftEmpty: stringMatcher,
            rightEmpty: stringMatcher,
            undetermined: stringMatcher,
            multipleLeft0: stringMatcher,
            multipleRight0: rightNode3,
            multipleRight1: rightNode1,
            multipleRight2: rightNode5,
          });

          const ExpectedCriteria = Schema.Struct({
            multipleRight0: Schema.String.check(Schema.isPattern(/Right taxon node 3 /u)),
            multipleRight1: Schema.String.check(Schema.isPattern(/Right taxon node 1 /u)),
            multipleRight2: Schema.String.check(Schema.isPattern(/Right taxon node 5 /u)),
          });

          const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

          expect(question.criteria).toSatisfy(matchesExpectedCriteria);

          return Effect.succeed({
            answers: {
              relation: ProviderAnswers.Classify({
                label: "multipleRight2",
                probabilities: {
                  equal: 0,
                  properSubset: 0,
                  properSuperset: 0,
                  partialOverlap: 0,
                  disjoint: 0,
                  bothEmpty: 0,
                  leftEmpty: 0,
                  rightEmpty: 0,
                  undetermined: 0,
                  multipleLeft0: 0,
                  multipleRight0: 0,
                  multipleRight1: 0,
                  multipleRight2: 1,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* TaxonSet.overlaps(left, right);

      const expected = TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation: "overlap",
        side: "right",
        taxon: duplicate,
      });

      expect(result).toEqual(expected);

      if (!TaxonSetRelationJudgment.guards.MultipleTaxaInSet(result))
        throw new Error("Expected clarification");

      expect(result.taxon).toBe(duplicate);
      expect(result.taxon).not.toBe(a);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("keeps a shared DAG compact with bounded source-name reads", () => {
  const name = TaxonName.make("A");
  const leafReads = MutableRef.make(0);

  const leaf = TaxonSet.of({
    get scientificName() {
      MutableRef.increment(leafReads);

      return name;
    },
  });

  const expression = Iterable.reduce<number, TaxonSet.TaxonSet>(
    Iterable.range(1, 12),
    leaf,
    (previous) => TaxonSet.union(previous, previous),
  );

  // Observe preparation, not construction; every read returns the original valid name.
  MutableRef.set(leafReads, 0);

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        // One taxon plus twelve distinct unions, shared by both roots.
        expect(state).toHaveProperty("nodes.length", 13);
        expect(state).toMatchObject({ left: 0, right: 0 });
        expect(state).toHaveProperty(
          "nodes.0",
          TestJson.decodeSync('{"_tag":"Union","operands":[1,1]}'),
        );
        expect(state).toHaveProperty(
          "nodes.11",
          TestJson.decodeSync('{"_tag":"Union","operands":[12,12]}'),
        );
        expect(state).toHaveProperty("nodes.12.record", { scientificName: "A" });

        const question = relationQuestion(decisions);
        const stringMatcher: unknown = expect.any(globalThis.String);

        expect(question.criteria).toStrictEqual({
          equal: stringMatcher,
          properSubset: stringMatcher,
          properSuperset: stringMatcher,
          partialOverlap: stringMatcher,
          disjoint: stringMatcher,
          bothEmpty: stringMatcher,
          leftEmpty: stringMatcher,
          rightEmpty: stringMatcher,
          undetermined: stringMatcher,
          multipleLeft0: stringMatcher,
          multipleRight0: stringMatcher,
        });

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "equal",
              probabilities: {
                equal: 1,
                properSubset: 0,
                properSuperset: 0,
                partialOverlap: 0,
                disjoint: 0,
                bothEmpty: 0,
                leftEmpty: 0,
                rightEmpty: 0,
                undetermined: 0,
                multipleLeft0: 0,
                multipleRight0: 0,
              },
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const equivalence = yield* TaxonSet.equivalent(expression, expression);
    expect(equivalence).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "equivalent" }),
    );
    expect(MutableRef.get(leafReads)).toBeLessThanOrEqual(64);
  }).pipe(Effect.provide(layer));
});

// Deliberate mutation bypasses public constructors to exercise malformed nominal graphs.
it.effect.each([
  [
    "cycle",
    () => {
      const branch = TaxonSet.union(TaxonSet.empty(), TaxonSet.empty());
      // Approved exception: create a cycle in a nominal graph to test rejection before transport.
      Object.assign(branch, { operands: [branch] });

      return branch;
    },
  ],
  [
    "blank nested name",
    () => {
      const record = { scientificName: TaxonName.make("A") };
      const leaf = TaxonSet.of(record);
      const branch = TaxonSet.union(leaf, leaf);
      // @ts-expect-error Untyped consumers can corrupt a previously valid identifying field.
      record.scientificName = " ";

      return branch;
    },
  ],
  [
    "empty operands",
    () => {
      const branch = TaxonSet.union(TaxonSet.empty(), TaxonSet.empty());
      // Approved exception: empty a nominal union to test rejection before transport.
      Object.assign(branch, { operands: [] });

      return branch;
    },
  ],
  [
    "primitive child",
    () => {
      const branch = TaxonSet.difference(TaxonSet.empty(), TaxonSet.empty());
      // Approved exception: insert a primitive child into a nominal graph to test rejection before transport.
      Object.assign(branch, { right: 17 });

      return branch;
    },
  ],
] as const)("rejects a nominal expression with %s before transport", ([scenario, make]) => {
  const expression = make();

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: () => Effect.die("No request expected"),
    }),
  );

  return Effect.gen(function* () {
    const error = yield* Effect.flip(
      TaxonSet.overlaps(expression, TaxonSet.of(TaxonName.make("B"))),
    );

    if (scenario === "cycle") {
      assert(AiError.isAiError(error));
      expect(error).toMatchObject({ module: "TaxonSetGraph", method: "compile" });
      expect(error.reason).toBeInstanceOf(AiError.InvalidUserInputError);
    } else {
      assert(error instanceof Errors.InvalidInput);
      expect(error.cause).toSatisfy(Schema.isSchemaError);
    }
  }).pipe(Effect.provide(layer));
});

it.effect("accepts an Effect-rescaled set answer despite zero confidence", () => {
  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      probabilityPrecision: 1,
      decide: () =>
        Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "properSubset",
              confidence: 0,
              probabilities: relationProbabilities({ properSubset: 0.6, disjoint: 0.3 }),
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        }),
    }),
  );

  return Effect.gen(function* () {
    const a = TaxonSet.of(TaxonName.make("A"));

    const subset = yield* TaxonSet.isSubsetOf(a, a, {
      policy: AcceptancePolicy.make({ minimumSupport: 0.65, minimumMargin: 0.3 }),
    });

    expect(subset).toEqual(TaxonSetRelationJudgment.cases.Yes.make({ relation: "subset" }));
  }).pipe(Effect.provide(layer));
});

for (const [relation, operation, yesTag, noTag, yesLabel, noLabel] of operations) {
  it.effect.each([
    [yesLabel, TaxonSetRelationJudgment.cases[yesTag].make({ relation })],
    [noLabel, TaxonSetRelationJudgment.cases[noTag].make({ relation })],
    ["undetermined", TaxonSetRelationJudgment.cases.Undetermined.make({ relation })],
    [
      "multipleLeft0",
      TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation,
        side: "left",
        taxon: TaxonSet.of(TaxonName.make("A")),
      }),
    ],
    [
      "multipleRight0",
      TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation,
        side: "right",
        taxon: TaxonSet.of(TaxonName.make("B")),
      }),
    ],
  ] as const)(`maps ${relation} selected fixture %s to its original side`, ([label, expected]) =>
    Effect.gen(function* () {
      const left = TaxonSet.of(TaxonName.make("A"));
      const right = TaxonSet.of(TaxonName.make("B"));

      const result = yield* operation(left, right).pipe(
        Effect.provide(
          relationLayer(
            ProviderAnswers.Classify({
              label,
              probabilities: relationProbabilities({ [label]: 1 }),
            }),
          ),
        ),
      );

      expect(result).toEqual(expected);

      if (Predicate.isTagged(result, "MultipleTaxaInSet"))
        expect(result.taxon).toBe(result.side === "left" ? left : right);
    }),
  );
}

it.effect(
  "enumerates unique source nodes per side, retaining equal-name entries and original side",
  () => {
    const a = TaxonSet.of(TaxonName.make("A"));
    const b = TaxonSet.of(TaxonName.make("B"));
    const c = TaxonSet.of(TaxonName.make("C"));

    const left = TaxonSet.difference(
      TaxonSet.union(a, TaxonSet.intersection(b, a)),
      TaxonSet.of(TaxonName.make("A")),
    );

    const right = TaxonSet.union(c, TaxonSet.difference(a, c));
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ decisions }) => {
          calls++;
          const question = relationQuestion(decisions);
          const stringMatcher: unknown = expect.any(globalThis.String);
          expect(question.criteria).toStrictEqual({
            equal: stringMatcher,
            properSubset: stringMatcher,
            properSuperset: stringMatcher,
            partialOverlap: stringMatcher,
            disjoint: stringMatcher,
            bothEmpty: stringMatcher,
            leftEmpty: stringMatcher,
            rightEmpty: stringMatcher,
            undetermined: stringMatcher,
            multipleLeft0: stringMatcher,
            multipleLeft1: stringMatcher,
            multipleLeft2: stringMatcher,
            multipleRight0: stringMatcher,
            multipleRight1: stringMatcher,
          });

          const ExpectedCriteria = Schema.Struct({
            multipleLeft0: Schema.String.check(Schema.isPattern(/Left taxon node 3 /u)),
            multipleLeft1: Schema.String.check(Schema.isPattern(/Left taxon node 5 /u)),
            multipleLeft2: Schema.String.check(Schema.isPattern(/Left taxon node 2 /u)),
            multipleRight0: Schema.String.check(Schema.isPattern(/Right taxon node 7 /u)),
            multipleRight1: Schema.String.check(Schema.isPattern(/Right taxon node 3 /u)),
          });

          const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

          expect(question.criteria).toSatisfy(matchesExpectedCriteria);

          return Effect.succeed({
            answers: {
              relation: ProviderAnswers.Classify({
                label: "multipleRight1",
                probabilities: {
                  equal: 0,
                  properSubset: 0,
                  properSuperset: 0,
                  partialOverlap: 0,
                  disjoint: 0,
                  bothEmpty: 0,
                  leftEmpty: 0,
                  rightEmpty: 0,
                  undetermined: 0,
                  multipleLeft0: 0,
                  multipleLeft1: 0,
                  multipleLeft2: 0,
                  multipleRight0: 0,
                  multipleRight1: 1,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const result = yield* TaxonSet.isSubsetOf(left, right);

      const expected = TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation: "subset",
        side: "right",
        taxon: a,
      });

      expect(result).toEqual(expected);

      if (!TaxonSetRelationJudgment.guards.MultipleTaxaInSet(result))
        throw new Error("Expected clarification");
      expect(result.taxon).toBe(a);
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("uses only the listed literal Empty shortcuts, without certifying other inputs", () => {
  const empty = TaxonSet.empty();
  const problematic = TaxonSet.of(TaxonName.make("A and B"));

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({ decide: () => Effect.die("No requests expected") }),
  );

  return Effect.gen(function* () {
    const emptySubset = yield* TaxonSet.isSubsetOf(empty, problematic);
    expect(emptySubset).toEqual(TaxonSetRelationJudgment.cases.Yes.make({ relation: "subset" }));

    const properSubset = yield* TaxonSet.isProperSubsetOf(problematic, empty);
    expect(properSubset).toEqual(
      TaxonSetRelationJudgment.cases.No.make({ relation: "proper-subset" }),
    );

    const emptyEquivalence = yield* TaxonSet.equivalent(empty, empty);
    expect(emptyEquivalence).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "equivalent" }),
    );

    const leftEmptyOverlap = yield* TaxonSet.overlaps(empty, problematic);
    expect(leftEmptyOverlap).toEqual(
      TaxonSetRelationJudgment.cases.No.make({ relation: "overlap" }),
    );

    const rightEmptyOverlap = yield* TaxonSet.overlaps(problematic, empty);
    expect(rightEmptyOverlap).toEqual(
      TaxonSetRelationJudgment.cases.No.make({ relation: "overlap" }),
    );

    const leftEmptyDisjoint = yield* TaxonSet.disjoint(empty, problematic);
    expect(leftEmptyDisjoint).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "disjoint" }),
    );

    const rightEmptyDisjoint = yield* TaxonSet.disjoint(problematic, empty);
    expect(rightEmptyDisjoint).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "disjoint" }),
    );

    const invalidOperand = {};
    // @ts-expect-error Shortcut facts do not validate the unused right operand.
    const invalidOperandSubset = yield* TaxonSet.isSubsetOf(empty, invalidOperand);
    expect(invalidOperandSubset).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "subset" }),
    );
  }).pipe(Effect.provide(layer));
});

it.effect("does not invent emptiness or inhabitation from nonliteral syntax", () => {
  const empty = TaxonSet.empty();
  const a = TaxonSet.of(TaxonName.make("A"));
  const nonliteralEmpty = TaxonSet.difference(a, a);
  const zeroNames = TaxonSet.union(empty, empty);
  const seen: unknown[] = [];
  const stringMatcher: unknown = expect.any(globalThis.String);

  const baseCriteria = {
    equal: stringMatcher,
    properSubset: stringMatcher,
    properSuperset: stringMatcher,
    partialOverlap: stringMatcher,
    disjoint: stringMatcher,
    bothEmpty: stringMatcher,
    leftEmpty: stringMatcher,
    rightEmpty: stringMatcher,
    undetermined: stringMatcher,
  };

  const emptyNode = Schema.TaggedStruct("Empty", {});
  const taxonNode = Schema.TaggedStruct("Taxon", {});
  const differenceNode = Schema.TaggedStruct("Difference", {});
  const unionNode = Schema.TaggedStruct("Union", {});

  const fixtures = [
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([differenceNode, taxonNode, emptyNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(2),
        }),
      ),
      criteria: { ...baseCriteria, multipleLeft0: stringMatcher },
      label: "equal",
      probabilities: relationProbabilities({ equal: 1 }, { multipleLeft0: 0 }),
    },
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([emptyNode, taxonNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(1),
        }),
      ),
      criteria: { ...baseCriteria, multipleRight0: stringMatcher },
      label: "equal",
      probabilities: relationProbabilities({ equal: 1 }, { multipleRight0: 0 }),
    },
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([taxonNode, emptyNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(1),
        }),
      ),
      criteria: { ...baseCriteria, multipleLeft0: stringMatcher },
      label: "equal",
      probabilities: relationProbabilities({ equal: 1 }, { multipleLeft0: 0 }),
    },
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([emptyNode, differenceNode, taxonNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(1),
        }),
      ),
      criteria: { ...baseCriteria, multipleRight0: stringMatcher },
      label: "properSubset",
      probabilities: relationProbabilities({ properSubset: 1 }, { multipleRight0: 0 }),
    },
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([unionNode, emptyNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(0),
        }),
      ),
      criteria: baseCriteria,
      label: "equal",
      probabilities: relationProbabilities({ equal: 1 }, {}),
    },
    {
      matches: Schema.is(
        Schema.Struct({
          nodes: Schema.Tuple([differenceNode, taxonNode]),
          left: Schema.Literal(0),
          right: Schema.Literal(0),
        }),
      ),
      criteria: { ...baseCriteria, multipleLeft0: stringMatcher, multipleRight0: stringMatcher },
      label: "equal",
      probabilities: relationProbabilities({ equal: 1 }),
    },
  ];

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ state, decisions }) => {
        seen.push(state);
        const question = relationQuestion(decisions);
        const fixture = Option.getOrThrow(Array.findFirst(fixtures, (row) => row.matches(state)));
        expect(question.criteria).toStrictEqual(fixture.criteria);

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: fixture.label,
              probabilities: fixture.probabilities,
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const subset = yield* TaxonSet.isSubsetOf(nonliteralEmpty, empty);
    expect(subset).toEqual(TaxonSetRelationJudgment.cases.Yes.make({ relation: "subset" }));

    const leftEquivalence = yield* TaxonSet.equivalent(empty, a);
    expect(leftEquivalence).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "equivalent" }),
    );

    const rightEquivalence = yield* TaxonSet.equivalent(a, empty);
    expect(rightEquivalence).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "equivalent" }),
    );

    const properSubset = yield* TaxonSet.isProperSubsetOf(empty, nonliteralEmpty);
    expect(properSubset).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "proper-subset" }),
    );

    const overlap = yield* TaxonSet.overlaps(zeroNames, zeroNames);
    expect(overlap).toEqual(TaxonSetRelationJudgment.cases.Yes.make({ relation: "overlap" }));

    const disjoint = yield* TaxonSet.disjoint(nonliteralEmpty, nonliteralEmpty);
    expect(disjoint).toEqual(TaxonSetRelationJudgment.cases.No.make({ relation: "disjoint" }));

    expect(seen).toHaveLength(6);
    expect(seen[4]).toEqual(
      TestJson.decodeSync(`{
      "nodes": [{ "_tag": "Union", "operands": [1, 1] }, { "_tag": "Empty" }],
      "left": 0,
      "right": 0
    }`),
    );
  }).pipe(Effect.provide(layer));
});

for (const [relation, operation, yesTag, , yesLabel, noLabel] of operations) {
  it.effect.each([
    [
      "weak",
      yesLabel,
      { [yesLabel]: 0.4, [noLabel]: 0.3, undetermined: 0.3 },
      0.5,
      0,
      "Undetermined",
    ],
    ["tied", "multipleLeft0", { multipleLeft0: 0.5, [yesLabel]: 0.5 }, 0, 0, "Undetermined"],
    ["nonleading provider selection", noLabel, { [yesLabel]: 0.6, [noLabel]: 0.4 }, 0, 0, yesTag],
    [
      "nonleading uncertain selection",
      "undetermined",
      { [yesLabel]: 0.9, undetermined: 0.1 },
      0,
      0,
      yesTag,
    ],
    [
      "split diagnoses not summed",
      "multipleLeft0",
      { multipleLeft0: 0.4, multipleRight0: 0.35, [yesLabel]: 0.25 },
      0.5,
      0,
      "Undetermined",
    ],
    [
      "exact support",
      yesLabel,
      { [yesLabel]: 0.6, [noLabel]: 0.4 },
      0.6000000000000001,
      0,
      "Undetermined",
    ],
    [
      "beyond epsilon",
      yesLabel,
      { [yesLabel]: 0.6, [noLabel]: 0.4 },
      0.6,
      0.2000000000000003,
      "Undetermined",
    ],
  ] as const)(
    `applies ${relation} policy: %s`,
    ([_case, label, probabilities, minimumSupport, minimumMargin, expectedTag]) =>
      Effect.gen(function* () {
        const a = TaxonSet.of(TaxonName.make("A"));
        const b = TaxonSet.of(TaxonName.make("B"));

        const comparison = yield* operation(a, b, {
          policy: AcceptancePolicy.make({ minimumSupport, minimumMargin }),
        }).pipe(
          Effect.provide(
            relationLayer(
              ProviderAnswers.Classify({
                label,
                probabilities: relationProbabilities(probabilities),
              }),
            ),
          ),
        );

        expect(comparison).toEqual(TaxonSetRelationJudgment.cases[expectedTag].make({ relation }));
      }),
  );
  it.effect(`accepts ${relation} exact support and margin boundary`, () =>
    Effect.gen(function* () {
      const a = TaxonSet.of(TaxonName.make("A"));
      const b = TaxonSet.of(TaxonName.make("B"));

      const result = yield* operation(a, b, {
        policy: AcceptancePolicy.make({ minimumSupport: 0.6, minimumMargin: 0.2 }),
      }).pipe(
        Effect.provide(
          relationLayer(
            ProviderAnswers.Classify({
              label: "multipleRight0",
              probabilities: relationProbabilities({ [yesLabel]: 0.4, multipleRight0: 0.6 }),
            }),
          ),
        ),
      );

      const expected = TaxonSetRelationJudgment.cases.MultipleTaxaInSet.make({
        relation,
        side: "right",
        taxon: b,
      });

      expect(result).toEqual(expected);
    }),
  );
}

it.effect("builds per-execution name inventories for repeated and interleaved set requests", () => {
  const a = TaxonSet.of(TaxonName.make("A"));
  const b = TaxonSet.of(TaxonName.make("B"));
  const seen: unknown[] = [];
  const stringMatcher: unknown = expect.any(globalThis.String);
  const leftNode0: unknown = expect.stringContaining("Left taxon node 0 ");
  const rightNode0: unknown = expect.stringContaining("Right taxon node 0 ");
  const leftNode1: unknown = expect.stringContaining("Left taxon node 1 ");
  const leftNode2: unknown = expect.stringContaining("Left taxon node 2 ");

  const baseCriteria = {
    equal: stringMatcher,
    properSubset: stringMatcher,
    properSuperset: stringMatcher,
    partialOverlap: stringMatcher,
    disjoint: stringMatcher,
    bothEmpty: stringMatcher,
    leftEmpty: stringMatcher,
    rightEmpty: stringMatcher,
    undetermined: stringMatcher,
  };

  const sharedLeafCriteria = Schema.is(Schema.Struct({ multipleRight0: Schema.String }));
  const unionCriteria = Schema.is(Schema.Struct({ multipleLeft1: Schema.String }));

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        const question = relationQuestion(decisions);
        seen.push(question.criteria);

        const isSharedLeaf = sharedLeafCriteria(question.criteria);

        if (isSharedLeaf) {
          expect(question.criteria).toStrictEqual({
            ...baseCriteria,
            multipleLeft0: leftNode0,
            multipleRight0: rightNode0,
          });
        } else {
          expect(unionCriteria(question.criteria)).toBe(true);
          expect(question.criteria).toStrictEqual({
            ...baseCriteria,
            multipleLeft0: leftNode1,
            multipleLeft1: leftNode2,
          });
        }

        const probabilities = isSharedLeaf
          ? relationProbabilities({ undetermined: 1 })
          : { ...baseProbabilities, undetermined: 1, multipleLeft0: 0, multipleLeft1: 0 };

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "undetermined",
              probabilities,
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  const first = TaxonSet.overlaps(a, a);
  const second = TaxonSet.equivalent(TaxonSet.union(a, b), TaxonSet.empty());

  return Effect.gen(function* () {
    yield* Effect.all([first, second], { concurrency: 2 });
    yield* first;
    expect(seen).toHaveLength(3);
    expect(Array.filter(seen, sharedLeafCriteria)).toHaveLength(2);
    expect(Array.filter(seen, unionCriteria)).toHaveLength(1);
  }).pipe(Effect.provide(layer));
});

it.effect.each(operations)(
  "rejects invalid attempted %s input before traversal or transport",
  ([_relation, operation]) => {
    let calls = 0;

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: () => {
          calls++;

          return Effect.die("No requests expected");
        },
      }),
    );

    return Effect.gen(function* () {
      const differenceWithoutRight = Schema.TaggedStruct("Difference", { left: Schema.Unknown });
      const malformed = differenceWithoutRight.make({ left: TaxonSet.empty() });

      const error = yield* Effect.flip(
        // @ts-expect-error Malformed untyped expression lacks the right operand.
        operation(malformed, TaxonSet.of(TaxonName.make("A"))),
      );

      assert(error instanceof Errors.InvalidInput);
      expect(error.cause).toSatisfy(Schema.isSchemaError);
      expect(calls).toBe(0);
    }).pipe(Effect.provide(layer));
  },
);

it.effect.each(operations)(
  "preserves attempted provider failure for %s",
  ([_relation, operation]) => {
    const reason = new AiError.UnknownError({ description: "fixture unavailable" });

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
      const a = TaxonSet.of(TaxonName.make("A"));
      const error = yield* Effect.flip(operation(a, a));
      expect(error).toBe(failure);
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect.each(operations)("rejects a missing answer for %s", ([_relation, operation]) =>
  Effect.gen(function* () {
    const a = TaxonSet.of(TaxonName.make("A"));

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

    const error = yield* Effect.flip(operation(a, a).pipe(Effect.provide(layer)));
    assert(AiError.isAiError(error));
    expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
  }),
);

it.effect.each(operations)(
  "keeps pending %s interruption without retry or fallback",
  ([_relation, operation]) =>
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

      const a = TaxonSet.of(TaxonName.make("A"));
      const fiber = yield* operation(a, a).pipe(Effect.provide(layer), Effect.forkChild);
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(calls).toBe(1);
    }),
);

it.effect.each(operations)("preserves a provider defect for %s", ([_relation, operation]) => {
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
    const a = TaxonSet.of(TaxonName.make("A"));
    const exit = yield* Effect.exit(operation(a, a));
    expect(Exit.isFailure(exit)).toBe(true);
    const cause = Option.getOrThrow(Exit.getCause(exit));
    expect(cause.reasons).toHaveLength(1);
    const actualDefect = Cause.findDefect(cause).pipe(Result.getOrThrow);
    expect(actualDefect).toEqual(defect);
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect("maps a single overlap observation to disjoint without another classification", () => {
  let calls = 0;
  const set = TaxonSet.of(TaxonName.make("A"));

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        calls++;
        relationQuestion(decisions);

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "partialOverlap",
              probabilities: relationProbabilities({ partialOverlap: 1 }),
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const disjoint = yield* TaxonSet.disjoint(set, set);
    expect(disjoint).toEqual(TaxonSetRelationJudgment.cases.No.make({ relation: "disjoint" }));
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect("asks overlap directly with one complete-expression classification", () => {
  let calls = 0;
  const set = TaxonSet.of(TaxonName.make("A"));

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        calls++;
        const question = relationQuestion(decisions);

        const ExpectedCriteria = Schema.Struct({
          partialOverlap: Schema.String,
          disjoint: Schema.String,
        });

        const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

        expect(question.criteria).toSatisfy(matchesExpectedCriteria);

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "disjoint",
              probabilities: relationProbabilities({ disjoint: 1 }),
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const overlap = yield* TaxonSet.overlaps(set, set);
    expect(overlap).toEqual(TaxonSetRelationJudgment.cases.No.make({ relation: "overlap" }));
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect("asks organism-set equivalence directly even for the same expression", () => {
  let calls = 0;
  const set = TaxonSet.of(TaxonName.make("A"));

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        calls++;
        const question = relationQuestion(decisions);

        const ExpectedCriteria = Schema.Struct({
          equal: Schema.String,
        });

        const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

        expect(question.criteria).toSatisfy(matchesExpectedCriteria);

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "equal",
              probabilities: relationProbabilities({ equal: 1 }),
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const equivalence = yield* TaxonSet.equivalent(set, set);
    expect(equivalence).toEqual(
      TaxonSetRelationJudgment.cases.Yes.make({ relation: "equivalent" }),
    );
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect("asks proper subset directly, including unequal organism sets", () => {
  let calls = 0;

  const layer = Layer.effect(
    DecisionModel.DecisionModel,
    DecisionModel.make({
      decide: ({ decisions }) => {
        calls++;
        const question = relationQuestion(decisions);

        const ExpectedCriteria = Schema.Struct({
          properSubset: Schema.String,
          leftEmpty: Schema.String,
        });

        const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

        expect(question.criteria).toSatisfy(matchesExpectedCriteria);

        return Effect.succeed({
          answers: {
            relation: ProviderAnswers.Classify({
              label: "equal",
              probabilities: relationProbabilities({ equal: 1 }, { multipleRight0: 0 }),
            }),
          },
          usage: { inputTokens: undefined, outputTokens: undefined },
        });
      },
    }),
  );

  return Effect.gen(function* () {
    const properSubset = yield* TaxonSet.isProperSubsetOf(
      TaxonSet.empty(),
      TaxonSet.of(TaxonName.make("A")),
    );

    expect(properSubset).toEqual(
      TaxonSetRelationJudgment.cases.No.make({ relation: "proper-subset" }),
    );
    expect(calls).toBe(1);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "asks one subset classification with complete encoded expressions and direct original-name choices",
  () => {
    let calls = 0;
    const left = TaxonSet.union(TaxonSet.of(TaxonName.make("A")), TaxonSet.of(TaxonName.make("B")));
    const right = TaxonSet.of(TaxonName.make("C"));

    const layer = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state, decisions }) => {
          calls++;
          expect(state).toEqual(
            TestJson.decodeSync(`{
            "nodes": [
              { "_tag": "Union", "operands": [1, 2] },
              { "_tag": "Taxon", "record": { "scientificName": "A" } },
              { "_tag": "Taxon", "record": { "scientificName": "B" } },
              { "_tag": "Taxon", "record": { "scientificName": "C" } }
            ],
            "left": 0,
            "right": 3
          }`),
          );

          const question = relationQuestion(decisions);

          const ExpectedCriteria = Schema.Struct({
            equal: Schema.String,
            properSubset: Schema.String,
            disjoint: Schema.String,
            undetermined: Schema.String,
            multipleLeft0: Schema.String.check(Schema.isPattern(/Left taxon node 1 /u)),
            multipleLeft1: Schema.String.check(Schema.isPattern(/Left taxon node 2 /u)),
            multipleRight0: Schema.String.check(Schema.isPattern(/Right taxon node 3 /u)),
          });

          const matchesExpectedCriteria = Schema.is(ExpectedCriteria);

          expect(question.criteria).toSatisfy(matchesExpectedCriteria);

          return Effect.succeed({
            answers: {
              relation: ProviderAnswers.Classify({
                label: "properSubset",
                probabilities: {
                  ...baseProbabilities,
                  properSubset: 1,
                  multipleLeft0: 0,
                  multipleLeft1: 0,
                  multipleRight0: 0,
                },
              }),
            },
            usage: { inputTokens: undefined, outputTokens: undefined },
          });
        },
      }),
    );

    return Effect.gen(function* () {
      const subset = yield* TaxonSet.isSubsetOf(left, right);
      expect(subset).toEqual(TaxonSetRelationJudgment.cases.Yes.make({ relation: "subset" }));
      expect(calls).toBe(1);
    }).pipe(Effect.provide(layer));
  },
);
