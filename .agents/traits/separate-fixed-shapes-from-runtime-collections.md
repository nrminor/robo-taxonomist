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
  to/from-entries round trip. Where an external contract requires keyed objects,
  isolate that representation behind a supported typed encoder/decoder or
  adapter. If the interface cannot be satisfied without the prohibited
  representation operations, surface that constraint and obtain an explicit
  design decision rather than silently adding a generic object conversion.
purpose: Keep fixed records, runtime lookup collections, and external
  representations distinct so that keys and outcomes retain their meaning and
  type guarantees.
---
```ts
// Before: runtime keys become object fields.
const names = Object.fromEntries(entries);
const name = names[id];

// After: runtime keys stay in a lookup collection.
const names = HashMap.fromIterable(entries);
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

Here Comparison is a fixed Schema.Struct with left and right TaxonName fields; MissingTaxon is a schema-tagged error carrying the missing id. The caller accesses comparison.left and comparison.right by name. For batch responses, validate each answer, store answers by runtime ID in a HashMap, and compare IDs with HashSets. A boundary is not blanket permission for Object.fromEntries or Struct.assign.