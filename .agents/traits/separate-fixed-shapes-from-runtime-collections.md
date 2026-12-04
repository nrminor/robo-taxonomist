---
name: separate-fixed-shapes-from-runtime-collections
subject: Data modeling and representation boundaries in Effect TypeScript
requirement: Model fields known at compile time with named TypeScript types or
  Effect schemas, explicit constructors, and named-field access. Model
  runtime-keyed lookup with HashMap and typed Option, Result, or Effect
  handling; use HashSet for membership and arrays for ordered sequences. Use a
  fixed schema for each entry's shape, not a struct with one field per runtime
  key. Do not use objects as dictionaries, manipulate prototypes, or use
  Struct.assign, Object APIs, Record APIs, or bracket property access to
  implement runtime collection operations. Moving data between structures must
  use explicit, type-checked constructors and accessors that preserve each
  structure's meaning; do not disguise object-dictionary modeling with a
  to/from-entries round trip. Entries round trips or tuples introduced solely
  to transfer data between collection or lookup structures require reconsidering
  the representation and using direct iteration and explicit construction
  instead. This does not prohibit tuples that are genuine domain data.
  Where an external contract requires keyed objects, directly iterate the
  internal collection to populate an explicitly typed object through field
  assignments at that boundary. Keep the object local to the boundary and
  retain HashMap for internal lookup. This narrow permission does not authorize
  Object APIs, entries conversions, helpers that merely conceal conversions,
  or reverse object-to-collection conversions. A boundary that needs no internal
  keyed lookup may decode externally required keyed objects with Effect schemas
  and validate their key agreement through schema-derived equivalence without
  introducing intermediate HashMaps or HashSets. Validate payloads independently;
  ignoring payloads for key comparison does not exempt them from validation.
  Compare schema-encoded or schema-decoded representations, not arbitrary raw
  objects. This permission does not authorize Record APIs or object manipulation
  for internal runtime collections. Other incompatible external
  interfaces require an explicit design decision.
purpose: Keep fixed records, runtime lookup collections, and external
  representations distinct so that keys and outcomes retain their meaning and
  type guarantees.
---
```ts
// Before: runtime keys become object fields.
const names = Object.fromEntries(entries);
const name = names[id];

// After: access the existing lookup collection directly.
const name = HashMap.get(names, id);
```

```ts
// Before: construction hides both lookup and missing values.
const comparison = Struct.assign({}, {
  left: names[leftId],
  right: names[rightId],
});

// After: typed lookup, then explicit fixed-field construction.
const requireName = (
  names: HashMap.HashMap<string, TaxonName>,
  id: string,
) => {
  const found = HashMap.get(names, id);
  const missing = () => new MissingTaxon({ id });

  return Effect.fromOption(found, missing);
};

const makeComparison = Effect.fnUntraced(function* (
  names: HashMap.HashMap<string, TaxonName>,
  leftId: string,
  rightId: string,
) {
  const left = yield* requireName(names, leftId);
  const right = yield* requireName(names, rightId);

  return Comparison.make({ left, right });
});
```

Here Comparison is a fixed Schema.Struct with left and right TaxonName fields; MissingTaxon is a schema-tagged error carrying the missing id. The caller accesses comparison.left and comparison.right by name. For batch responses requiring internal keyed lookup, validate each answer, store answers by runtime ID in a HashMap, and compare IDs with HashSets. A schema-only boundary with no internal lookup may instead decode the required keyed representation directly and compare its key shape with the encoded request, preserving rejection of missing and unexpected IDs. Do not introduce a collection solely to convert it back into the same external representation. A boundary is not blanket permission for Object.fromEntries or Struct.assign.

Direct field assignment into `{}` requires generated or validated keys that exclude inherited-setter keys such as `__proto__`. This precondition applies to both question IDs and probability labels below. Arbitrary-key contracts require the explicit boundary design decision described above; do not silently discard or reject keys allowed by that contract.

For an external provider contract requiring keyed objects, construct the required representation explicitly. Here answersById is a HashMap of question IDs to ProviderAnswer values. HashMap.forEach supplies each value and its key directly; the callback assigns the corresponding field without introducing tuple entries or an intermediate collection:

```ts
const answers: {
  [questionId: string]: DecisionModel.ProviderAnswer;
} = {};

HashMap.forEach(answersById, (answer, questionId) => {
  answers[questionId] = answer;
});

const response: DecisionModel.ProviderResponse = {
  answers,
  usage: {
    inputTokens: undefined,
    outputTokens: undefined,
  },
};
```

The collection owns traversal; the boundary owns construction. The same pattern applies to a provider's required probability object, starting from a HashMap of labels to probabilities:

```ts
const probabilities: {
  [label: string]: number;
} = {};

HashMap.forEach(probabilitiesByLabel, (probability, label) => {
  probabilities[label] = probability;
});
```

Both objects are external representations, not replacements for internal HashMap lookup. Keep this construction visible at the boundary rather than hiding it in a conversion-only helper. HashMap.toEntries followed by Record.fromEntries or Object.fromEntries introduces an unnecessary intermediate representation and is not an alternative to this pattern.
