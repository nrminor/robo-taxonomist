# `robo-taxonomist`

[![Latest npm version](https://img.shields.io/npm/v/robo-taxonomist)](https://www.npmjs.com/package/robo-taxonomist)
[![Monthly npm downloads](https://img.shields.io/npm/dm/robo-taxonomist)](https://www.npmjs.com/package/robo-taxonomist)

`robo-taxonomist` is a TypeScript library for biologists that provides utilities for resolving ambiguous taxonomic labels with decision models. For example, let's say you have the following taxon labels:

- "Voucher A17 | Quercus robur"
- "Voucher B42 | Fagus sylvatica"

Rather than using inscrutable and nested regex patterns and other techniques to identify whether these two labels are, say, within the same Order, `robo-taxonomist` leverages a decision model to give a clear, scored decision.

`robo-taxonomist` allows you to compare individual taxonomic records, test membership of one taxon within another, and build and compare sets of taxa. Using [Effect v4](https://effect.website/docs/v4/onboarding)'s AI API, it allows you to plug your own decision model of choice, supporting TypeSafe-AI's Jev, Cloudflare's Clef, OpenAI's decision API, and any other API-compatible model.

## Install

```sh
pnpm add robo-taxonomist
```

This release supports Effect `^4.0.0`. With default settings, pnpm and other package managers will automatically install the right version of Effect if missing. If your application already uses Effect, make sure its version satisfies the library's peer requirement.

## Repository checks

Run `mise run bootstrap` and `mise run demo:browser:install` to prepare a checkout. Run `mise run check` before handoff: it builds and tests the project and reviews changed source and tests against Traits. Use `mise run check:fast` between edits or `mise run check:offline` for the full credential-free suite.

Traits sends selected changed files to the configured decision provider (currently Cloudflare). On macOS, configure its local credentials with `mise run demo:credentials:account` and `mise run demo:credentials:token`.

The unattended review uses the same stored traits as the standard Traits MCP server. For local OpenCode setup, run `mise run traits:credentials:key`, `mise run traits:credentials:check`, and `mise run traits:connect`. No OpenAI key is needed in CI.

The Traits review gate requires zero unresolved findings. Fix violations and investigate inconclusive results. A maintainer may resolve a specific false positive in the PR review by recording the source revision, file and location, trait, evidence, and explicit approval. General approval of this policy does not resolve any finding. Changes relevant to the finding or trait invalidate that resolution and require review again.

Before revisiting reported findings, consult the [Traits review decision ledger](.agents/traits-review.md) for revision-specific accepted findings and pending decisions. Keep it updated with approval references and reassessment evidence; it does not suppress findings or change the gate.

The CLI and `traits-review` status still fail when any finding is reported, even if a maintainer resolves it; approval does not make the check green. If branch protection requires that status, a maintainer with an authorized GitHub bypass must use it for that PR after confirming every finding is resolved and the other required checks pass. If no bypass is available, the PR remains blocked. Operational errors are not findings and must be fixed and the review rerun; they cannot be resolved as false positives.

Most operations in this library require internet access as well as access to a live decision model. Wire it up in an Effect `DecisionModel` layer, as demonstrated below.

## Example

Below is a complete example application using Effect and `robo-taxonomist`. It compares records, tests membership, and partitions records. As its model, it uses TypeSafe-AI's Jev; set `TYPESAFE_API_KEY` in your environment to try it yourself, or replace the model layer with another `DecisionModel`.

The example imports Effect directly and uses the TypeSafe provider adapter. Declare those dependencies explicitly in the example application:

```sh
pnpm add effect@4.0.0 @effect/ai-typesafe@4.0.0
```

```ts
import { TypeSafeClient, TypeSafeDecisionModel } from "@effect/ai-typesafe";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RecordLabel, TaxonName, Taxonomy, TaxonSet } from "robo-taxonomist";

// Configure a provider once. Any Effect DecisionModel can fill this role.
const DecisionModelLive = TypeSafeDecisionModel.layer({ model: "jev-latest" }).pipe(
  Layer.provide(TypeSafeClient.layerConfig()), // Reads TYPESAFE_API_KEY.
  Layer.provide(FetchHttpClient.layer),
);

// Define the program as an Effect value
const program = Effect.gen(function* () {
  // Keep the original record text and your application's own fields.
  const oak = { label: RecordLabel.make("Voucher A17 | Quercus robur"), sampleId: "A17" };
  const beech = { label: RecordLabel.make("Voucher B42 | Fagus sylvatica"), sampleId: "B42" };

  // 1. Compare the species described by two records.
  // The answer is a typed judgment, which can include Undetermined.
  const comparison = yield* Taxonomy.sameSpecies(oak, beech);

  // 2. Combine whole taxa into a target, then test a record against it.
  const trees = TaxonSet.union(
    TaxonSet.of(TaxonName.make("Quercus")),
    TaxonSet.of(TaxonName.make("Fagus")),
  );
  // Membership asks whether every subject in this record belongs to the target.
  const membership = yield* Taxonomy.recordBelongsTo(beech, trees);

  // 3. Partition several records against one taxon.
  const partition = yield* Taxonomy.partitionRecordsByMembership(
    [oak, beech],
    TaxonName.make("Quercus"),
  );

  // 4. Classify the records against the taxa in a panel.
  // A record can match several targets; ranking keeps the accepted matches.
  const classified = yield* Taxonomy.classifyRecords([oak, beech], trees);

  // Buckets retain the original records, including sampleId.
  // Unresolved judgments stay separate so your application can review them.
  return {
    comparison,
    membership,
    memberIds: partition.Member.map((record) => record.sampleId),
    unresolvedIds: partition.Undetermined.map((record) => record.sampleId),
    matches: classified.records.map(({ record, ranking }) => ({
      sampleId: record.sampleId,
      taxa: ranking.map((match) => ({ assignment: match.taxon.record, judgment: match.judgment })),
    })),
  };
});

// Supply the model at the application boundary and run the complete program.
await Effect.runPromise(program.pipe(Effect.provide(DecisionModelLive), Effect.tap(Effect.log)));
```

With Node.js 24 or later, save the program as `example.mts` and run `node example.mts` after installing the packages and setting `TYPESAFE_API_KEY`. The `.mts` extension lets Node run this TypeScript example as an ES module.

The example returns the comparisons alongside your original sample identifiers and ranked matches. For these two records, you would expect different species, membership of the oak-and-beech target, and an oak in the `Quercus` partition. The answers come from the model, so the application also needs to handle unresolved results. With the default batching, a successful run makes four model calls: one each for the comparison, membership check, partition, and panel classification. The sections below explain those results and build on the same provider configuration.

## Contents

- [Working with taxonomic records](#working-with-taxonomic-records)
- [Comparing records and taxa](#comparing-records-and-taxa)
- [Building taxon sets](#building-taxon-sets)
- [Checking membership](#checking-membership)
- [Classifying records against a panel](#classifying-records-against-a-panel)
- [Supplying taxonomic hints](#supplying-taxonomic-hints)
- [Looking up taxa in a third-party reference taxonomy](#looking-up-taxa-in-a-third-party-reference-taxonomy)
- [Choosing an acceptance policy](#choosing-an-acceptance-policy)
- [Working with collections](#working-with-collections)
- [Running model-backed operations](#running-model-backed-operations)

## Working with taxonomic records

A central challenge in working with biological data is that taxonomic classifications are often mashed up in catch-all labels with other kinds of information. For example, many metagenomic classifiers simply use reference index headers as taxonomic labels, and those headers (think NCBI accession names) are much more than scientific names. Similarly, sample IDs in an experiment may contain a taxonomic label as well as a voucher number and a collection site. Sometimes we just get identifiers like `9606`, which need some kind of taxonomic framework to give them meaning.

`robo-taxonomist` APIs accept a variety of different fields, e.g. raw record labels, scientific names, or taxon IDs, but allow you to keep other information from your experiment alongside them. For example:

```ts
import { RecordLabel, TaxonId, TaxonName, Taxonomy } from "robo-taxonomist";

const specimen = {
  sampleId: "A17",
  location: "Wytham Woods",
  label: RecordLabel.make("Voucher A17 | Quercus robur"),
  scientificName: TaxonName.make("Quercus robur"),
  taxonId: TaxonId.make({ taxonomy: "ncbi", id: "38942" }),
};

const reference = {
  scientificName: TaxonName.make("Quercus petraea"),
};

const comparison = Taxonomy.sameGenus(specimen, reference);
```

The comparison uses the supplied `label`, `scientificName`, and `taxonId` fields together. It returns a judgment and leaves your records unchanged. `robo-taxonomist` APIs for directly comparing records all accept either a simple `RecordLabel` (which is basically a non-empty string) or an object with at least one of `label`, `scientificName`, and `taxonId`. A `TaxonId` has a `taxonomy`, an `id`, and an optional `release`. Supplying the release lets you distinguish assignments made against different versions of a taxonomy. All of this information can inform the connected decision model.

`RecordLabel.make` and `TaxonName.make` validate that the text is nonblank. They preserve the supplied text, including its spelling, capitalization, and whitespace. They do not check whether a name is currently accepted or uniquely identifies a taxon. Likewise, supplying several identifying fields does not automatically audit whether they agree. If your application needs an authoritative current assignment, obtain it from your preferred taxonomy service and retain its provenance.

The `.make` constructors are synchronous and throw on invalid input. When validating input as part of an Effect program, use `.makeEffect` instead:

```ts
import { Effect } from "effect";
import { RecordLabel, Taxonomy } from "robo-taxonomist";

const compareHeaders = (left: string, right: string) =>
  Effect.gen(function* () {
    const first = yield* RecordLabel.makeEffect(left);
    const second = yield* RecordLabel.makeEffect(right);
    return yield* Taxonomy.sameSpecies(first, second);
  });
```

Here, a blank header fails validation before the model is called. A valid header with insufficient taxonomic information can instead produce an `Undetermined` judgment.

## Comparing records and taxa

Suppose two vouchers describe different species of oak. Their labels differ, but the organisms can still belong to the same genus, family, or order:

```ts
import { Effect } from "effect";
import { RecordLabel, Taxonomy } from "robo-taxonomist";

const compareOaks = Effect.gen(function* () {
  const first = RecordLabel.make("Voucher A17 | Quercus robur");
  const second = RecordLabel.make("Voucher B42 | Quercus petraea");

  const identicalText = Taxonomy.sameLabel(first, second);
  const genus = yield* Taxonomy.sameGenus(first, second);
  const species = yield* Taxonomy.sameSpecies(first, second);
  const family = yield* Taxonomy.sameTaxonAtRank(first, second, "family");

  return { identicalText, genus, species, family };
});
```

`sameLabel` is a deterministic, exact string comparison and returns a boolean immediately. The other calls ask the model about the taxa represented by the records and return Effects. Creating `compareOaks` describes that work; running it with a provider executes the questions, just as in the opening example.

`robo-taxonomist` provides a number of taxonomic-rank-specific helpers: `sameDomain`, `sameKingdom`, `samePhylum`, `sameClass`, `sameOrder`, `sameFamily`, `sameGenus`, and `sameSpecies`. Use `sameTaxonAtRank` when the rank is selected by your application. At the moment, `robo-taxonomist` supports `domain`, `kingdom`, `phylum`, `class`, `order`, `family`, `genus`, and `species` as rank strings.

A rank comparison returns a tagged judgment with a `rank` field. For a clear single-taxon match, the result has this shape:

```json
{ "_tag": "SameTaxonAtRank", "rank": "genus" }
```

Records can also describe combinations, and this is where the value of `robo-taxonomist` in handling the hierarchical nature of taxonomy becomes clearer. As an example, a record describing both `Quercus robur` and `Quercus petraea` represents one genus but two species. A comparison can report equality of several taxa, inclusion of one record's taxa in the other's, partial sharing, or no shared taxa. These cases are differentiated in the result object provided for each decision:

| Judgment                    | Interpretation at the requested rank                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `SameTaxonAtRank`           | Both records describe the same single taxon.                                             |
| `SameMultipleTaxaAtRank`    | Both describe the same collection of two or more taxa.                                   |
| `SameTaxaAtRank`            | The taxa match, but their number is unresolved.                                          |
| `LeftTaxaWithinRightAtRank` | The right record includes all the left record's taxa and additional taxa.                |
| `RightTaxaWithinLeftAtRank` | The left record includes all the right record's taxa and additional taxa.                |
| `PartlySharedTaxaAtRank`    | The records share some taxa and each also describes others.                              |
| `NoSharedTaxaAtRank`        | The records share no taxa at this rank.                                                  |
| `DifferentTaxaAtRank`       | A difference is accepted, but its finer relationship is unresolved.                      |
| `Undetermined`              | The comparison remains unresolved.                                                       |
| `MultipleTaxaAtRank`        | A combined assignment needs clarification; `side` identifies `left`, `right`, or `both`. |

For questions about taxa themselves, `robo-taxonomist` provides `sameTaxon` and `taxonWithin`. Both accept a `TaxonName` or a structured record:

```ts
import { Effect } from "effect";
import { TaxonName, Taxonomy } from "robo-taxonomist";

const compareNames = Effect.gen(function* () {
  const identity = yield* Taxonomy.sameTaxon(
    TaxonName.make("Escherichia coli"),
    TaxonName.make("Bacterium coli"),
  );
  const containment = yield* Taxonomy.taxonWithin(
    TaxonName.make("Quercus robur"),
    TaxonName.make("Fagaceae"),
  );
  return { identity, containment };
});
```

`sameTaxon` can recognize differently named references to the same taxon (you know, because the underlying model is smart). Its cases are `SameTaxon`, `DifferentTaxa`, `Undetermined`, and `MultipleTaxa`; with the last including the side of the comparison needing disambiguation. `taxonWithin(inner, outer)` asks whether the inner taxon's organism(s) belong to the outer taxon, including equality. It returns `Contained`, `PartlyContained`, `Disjoint`, `NotContained`, `Undetermined`, or `MultipleTaxa`.

`PartlyContained` establishes that some organisms are inside and some outside. `NotContained` establishes that the inner taxon is not wholly contained without settling whether it is partly inside or entirely disjoint. These broader answers let an application retain a useful conclusion while leaving a finer question open.

## Building taxon sets

`TaxonSet` lets you describe a target panel of taxa and then compare them via operations inspired by set algebra. For example, you might want members of Fagaceae other than oaks:

```ts
import { TaxonName, TaxonSet } from "robo-taxonomist";

const family = TaxonSet.of(TaxonName.make("Fagaceae"));
const oaks = TaxonSet.of(TaxonName.make("Quercus"));
const beeches = TaxonSet.of(TaxonName.make("Fagus"));

const oakOrBeech = TaxonSet.union(oaks, beeches);
const oaksInFamily = TaxonSet.intersection(oaks, family);
const otherFamilyMembers = TaxonSet.difference(family, oaks);
const exclusive = TaxonSet.symmetricDifference(oaks, beeches);
const remaining = TaxonSet.complement(oaks, family);
const empty = TaxonSet.empty();
```

Build expressions through these factories rather than object literals: expression types carry nominal brands, so matching fields alone do not satisfy `TaxonSet.TaxonSet`. The brands are type-only and do not add fields to serialized data. Records supplied to `TaxonSet.of` remain structural and can carry your own metadata.

`union`, `intersection`, and `difference` each take two set expressions. `symmetricDifference` describes organisms in exactly one input set, and `complement(set, universe)` subtracts the set from the explicitly supplied universe. In this example, `remaining` and `otherFamilyMembers` describe the same directed difference.

For a collection of targets, use `unionAll` rather than repeatedly nesting binary unions:

```ts
const trees = TaxonSet.unionAll([oaks, beeches, TaxonSet.of(TaxonName.make("Betula"))]);
```

`TaxonSet.of` also accepts a record and keeps its fields:

```ts
import { TaxonId, TaxonName, TaxonSet } from "robo-taxonomist";

const oakAssignment = {
  scientificName: TaxonName.make("Quercus robur"),
  taxonId: TaxonId.make({ taxonomy: "ncbi", id: "38942" }),
  referenceId: "oak-reference",
};
const oakSpecies = TaxonSet.of(oakAssignment);
```

Each entry identifies one taxon. Use `union` or `unionAll` to combine taxa. The model receives the identifying fields; your extra fields remain available in `taxon.record` on returned matches.

To ask how the sets relate, run a relation question:

```ts
import { Effect } from "effect";
import { TaxonName, TaxonSet } from "robo-taxonomist";

const compareSets = Effect.gen(function* () {
  const oaks = TaxonSet.of(TaxonName.make("Quercus"));
  const family = TaxonSet.of(TaxonName.make("Fagaceae"));
  const shared = TaxonSet.intersection(oaks, family);

  const subset = yield* TaxonSet.isSubsetOf(oaks, family);
  const equivalent = yield* TaxonSet.equivalent(shared, oaks);
  const overlap = yield* TaxonSet.overlaps(oaks, family);

  return { subset, equivalent, overlap };
});
```

The available questions you can ask of taxon sets are `isSubsetOf`, `isProperSubsetOf`, `equivalent`, `overlaps`, and `disjoint`. Overlap asks whether there are any shared organisms, so equality and containment also count as overlap. A proper subset must exclude at least one organism from the containing set.

Rather than just reporting with booleans, these set relation questions return result objects that include a tag of `Yes`, `No`, or `Undetermined`; we recommend users handle these tags with exhaustive matching in Effect (see below). The result objects also include the `relation` that was asked. A `MultipleTaxaInSet` result includes `side` and the original `taxon` so you can review its `record`. When you intend a union, build it from separate `TaxonSet.of` expressions, as above.

Literal empty sets allow some answers without a model call: an empty set is a subset of any set, and an empty set cannot overlap another set. Other expressions, including ones you expect to be equivalent or empty, still ask the model. Building an expression and establishing its biological meaning, in other words, are separate operations.

## Checking membership

Membership asks whether every subject described by a record belongs to the target. A sample describing both an oak and a beech can belong to an oak-or-beech target while having mixed membership in an oak-only target:

```ts
import { Effect, Match } from "effect";
import { RecordLabel, TaxonName, Taxonomy, TaxonSet } from "robo-taxonomist";

const checkSample = Effect.gen(function* () {
  const sample = RecordLabel.make("Mixed sample: Quercus robur and Fagus sylvatica");
  const target = TaxonSet.of(TaxonName.make("Quercus"));
  const result = yield* Taxonomy.recordBelongsTo(sample, target);

  return Match.value(result).pipe(
    Match.tagsExhaustive({
      Member: () => "Every subject described by this record belongs to the target.",
      NotMember: () => "Every subject described by this record is outside the target.",
      MixedMembership: () => "The record describes subjects both inside and outside the target.",
      Undetermined: () => "The supplied information does not settle membership.",
      MultipleTaxaInTarget: ({ target }) => `Review the target: ${target.record.scientificName}`,
    }),
  );
});
```

The target can be a `TaxonName`, a structured record, or a `TaxonSet` expression. Use a name or record for one taxon and an expression for combinations or exclusions. The model receives the whole expression when assessing membership.

Handle `MixedMembership` separately from `NotMember`: a mixed sample contains relevant organisms even though it does not wholly belong to the target. Likewise, `Undetermined` is a successful unresolved answer. A failed model request is reported through the Effect error channel, as described under [running model-backed operations](#running-model-backed-operations).

## Classifying records against a panel

Suppose you have records from a microbial sample and want to inspect which of several supplied taxa they match. Some targets might be broad, such as Fungi, while others identify a genus or species within them. Build a panel from those taxa and pass it to `classifyRecords`:

```ts
import { Effect } from "effect";
import { CollectionExecution, RecordLabel, TaxonName, Taxonomy, TaxonSet } from "robo-taxonomist";

const classifySample = Effect.gen(function* () {
  const records = [
    { id: "r1", scientificName: TaxonName.make("Saccharomyces cerevisiae"), abundance: 8 },
    { id: "r2", scientificName: TaxonName.make("Saccharomyces"), abundance: 3 },
    { id: "r3", label: RecordLabel.make("unclassified microorganism"), abundance: 2 },
  ];

  const fungi = TaxonSet.of(TaxonName.make("Fungi"));
  const genus = TaxonSet.of(TaxonName.make("Saccharomyces"));
  const species = TaxonSet.of(TaxonName.make("Saccharomyces cerevisiae"));
  const panel = TaxonSet.union(fungi, TaxonSet.union(genus, species));
  const execution = CollectionExecution.make({ batchSize: 4, concurrency: 1 });

  const result = yield* Taxonomy.classifyRecords(records, panel, { execution });

  return {
    records: result.records.map(({ record, taxa, ranking }) => ({
      id: record.id,
      abundance: record.abundance,
      matches: ranking.map((match) => ({
        assignment: match.taxon.record,
        judgment: match.judgment,
      })),
      decisions: taxa.map((match) => ({
        assignment: match.taxon.record,
        judgment: match.judgment,
        label: match.answer.label,
        probabilities: match.answer.probabilities,
        confidence: match.answer.confidence,
      })),
    })),
    usage: result.usage,
  };
});
```

To run this program with the provider from the opening example:

```ts
await Effect.runPromise(
  classifySample.pipe(Effect.provide(DecisionModelLive), Effect.tap(Effect.log)),
);
```

Each row in `result.records` retains the original `record` and all target assessments in `taxa`. Each assessment includes the original target, the model's full `answer`, and a `judgment`: `SameTaxon`, `WithinTaxon`, `NotMatched`, or `Undetermined`. Accepted judgments include `support`; `ranking` lists the positive matches from highest to lowest support.

### Broad and specific targets can both match

As mentioned, taxonomy is inherently hierarchical; an identification of _Saccharomyces cerevisiae_ falls jointly under Fungi, Saccharomyces, and _Saccharomyces cerevisiae_. Handling this nestedness without complex hard-coded matching logic or a custom data structure can be difficult and brittle, and this is where `robo-taxonomist` leans instead on the intelligence of the decision model. The model will recognize that, for example, a genus-only identification of Saccharomyces can support a genus or broader classification, but is not sufficient evidence to establish membership within the particular species _Saccharomyces cerevisiae_.

For our _Saccharomyces cerevisiae_ example, all three matches are useful--it jointly falls within Fungi, Saccharomyces, and _Saccharomyces cerevisiae_. `robo-taxonomist` is built to preserve all matches when matching against a panel rather than forcing a choice of just one match. It does not automatically prefer the most specific taxonomic rank, select one bin per record, or split a record among competing bins. Furthermore, all matches are scored (see next section) and ranked, giving your application control over what's done with the model's judgments.

### Support, confidence, and abundance describe different things

Support is the probability assigned to the model's selected answer. The [acceptance policy](#choosing-an-acceptance-policy) sets the required support and lead over competing answers for a positive or negative judgment. Unresolved cases are `Undetermined`.

That said, neither a support value of `0.90` nor the underlying model provider's confidence establishes 90% empirical accuracy. Evaluate the model and acceptance policy on representative records with independently checked answers when you need a measured error rate.

## Supplying taxonomic hints

Sometimes, provided labels aren't quite enough information on their own for the model to make a correct decision. `robo-taxonomist` provides two solutions for this, with the first being the `TaxonomyHints` API. Hints allow the user to give the model additional context that could improve decisions without changing the labels or loosening the acceptance policy. As we'll demonstrate below, these hints can be provided to the whole application or just small parts.

As an example, let's say a label contains an older taxonomic name or a shorthand from a reference catalog. A hint could spell that out:

```ts
import { Effect } from "effect";
import { RecordLabel, TaxonName, Taxonomy, TaxonomyHint, TaxonomyHints } from "robo-taxonomist";

// construct a couple labels and put them in a collection
const first = RecordLabel.make("Isolate A17 | A. aceti");
const second = RecordLabel.make("Isolate B42 | Acetobacter aceti");
const isolates = [first, second];

// the target will be the family Acetobacteraceae
const family = TaxonName.make("Acetobacteraceae");

// APIs like Taxonomy.partitionRecordsByMembership take hints in a collection
const hints = [TaxonomyHint.make("In these records, A. aceti means Acetobacter aceti.")];

const partition = Taxonomy.partitionRecordsByMembership(isolates, family, { hints });
```

When several decisions might need the same hints, you can wrap the whole workflow with `withHints`. Use `withAddedHints` when one part of it needs extra context without replacing what it inherited:

```ts
const archived = RecordLabel.make("Archive B19 | AA");
const archiveHints = [TaxonomyHint.make("In this archive, AA means Acetobacter aceti.")];

const checkIsolates = Effect.gen(function* () {
  const membership = yield* Taxonomy.partitionRecordsByMembership(isolates, family);
  const sameSpecies = yield* Taxonomy.sameSpecies(first, archived).pipe(
    TaxonomyHints.withAddedHints(archiveHints),
  );

  return { membership, sameSpecies };
});

// Taxonomy.withHints replaces the hints provided in checkIsolates
const withCatalogHints = checkIsolates.pipe(TaxonomyHints.withHints(hints));
```

You can also provide hints as part of your Effect application's configuration in an Effect layer. Here we provide it alongside the model layer from the opening example:

```ts
const CatalogHints = TaxonomyHints.layer(hints);

await Effect.runPromise(checkIsolates.pipe(Effect.provide([CatalogHints, DecisionModelLive])));
```

A call inherits its surrounding hints when you omit the `hints` option. An explicit `{ hints: [...] }` replaces them for that call; `{ hints: [] }` turns them off. Likewise, `withHints([])` turns them off for the wrapped workflow, as mentioned in the example above.

## Looking up taxa in a third-party reference taxonomy

In addition to hints, `robo-taxonomist` also supports supplementing decision model intelligence with a known, third-party taxonomy lookup, such as NCBI's "taxonomy dump" system. Currently, only local taxonomy dump lookups are supported, but support for other taxonomies, including GTDB and ICTV, is planned.

To use NCBI, unpack a [taxonomy dump](https://ftp.ncbi.nlm.nih.gov/pub/taxonomy/taxdump_archive/) into a directory containing `nodes.dmp`, `names.dmp`, `merged.dmp`, and `delnodes.dmp` files. If that directory is called `taxdump/`, you can work with it in the `TaxonLookup` API like so:

```ts
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import {
  IdLookup,
  NcbiDump,
  NcbiTaxonId,
  NcbiTaxonomy,
  TaxonLookup,
  TaxonName,
} from "robo-taxonomist";

// construct a live lookup layer, giving it access to the dump files and the node runtime
// for filesystem access
const LookupLive = NcbiTaxonomy.layer.pipe(
  Layer.provide(NcbiDump.layerAt({ directory: "./taxdump", release: "2025-07-01" })),
  Layer.provide(NodeServices.layer),
);

// use TaxonId.make or NcbiTaxonId.make here. The latter enables more internal checks
// when comparing an ID against a particular dump release.
const oakId = NcbiTaxonId.make({ id: "38942" });
const oakName = TaxonName.make("Quercus robur");

const inspectOak = Effect.gen(function* () {
  const lookup = yield* TaxonLookup;

  // lookup by taxid. The result is tagged Found, Merged, Deleted, or NotFound and can
  // be matched on exhaustively
  const result = yield* lookup.byId(oakId);
  const reportId = IdLookup.match(result, {
    Found: ({ entry }) => Effect.log("Current taxon", entry.taxon),
    Merged: ({ requested, entry }) => Effect.log("Merged ID", requested, entry.taxon.taxonId),
    Deleted: ({ requested }) => Effect.log("Deleted ID", requested),
    NotFound: ({ requested }) => Effect.log("Unknown ID", requested),
  });
  yield* reportId;

  // lookup by name is also supported
  const candidates = yield* lookup.byName(oakName);
  yield* Effect.log("Name candidates", candidates);

  // lookup within the taxonomic hierarchy is also supported
  const genus = yield* lookup.genusOf(oakId);
  const nameMatches = yield* lookup.hasName(oakId, oakName);

  yield* Effect.log({ genus, nameMatches });
});

await Effect.runPromise(inspectOak.pipe(Effect.provide(LookupLive)));
```

To use your own taxonomy source, build the service with `TaxonLookup.fromProvider({ source, byId, byName })` and provide it with `Layer.succeed(TaxonLookup, lookup)`. The library adds name checks and rank lookups to those two provider queries.

The `NcbiDump` release property is optional; if you omit it, `robo-taxonomist` can't check to make sure a given taxid is being checked against the right dump release.

When provided, a deterministic check against a taxonomy lookup takes precedence over the decision model and can spare a model call entirely. If the lookup can't resolve a given question, `robo-taxonomist` will fall back to the provided decision model. For example, here we compare two ID-backed records with the same `sameGenus` call, using the model layer from the opening example:

```ts
import { TaxonId, Taxonomy } from "robo-taxonomist";

const reference = { taxonId: TaxonId.make({ taxonomy: "ncbi", id: "58331" }) };
const comparison = Taxonomy.sameGenus({ taxonId: oakId, scientificName: oakName }, reference);

await Effect.runPromise(
  comparison.pipe(
    Effect.tap((judgment) => Effect.log(judgment)),
    Effect.provide([LookupLive, DecisionModelLive]),
  ),
);
```

Let's say you want to provide the lookup at the application level but opt out of it in a particular scope. To force a model-only comparison, use `Effect.updateContext(Context.omit(TaxonLookup))` (with `Context` from `effect`). This hides the service for that comparison, leaving the loaded lookup for use elsewhere.

You can also use the model first when you start with a free-text label. For example, use `classifyRecords` against a panel of known scientific names with taxon IDs. Once you've chosen a match that identifies the taxon, yield `TaxonLookup` and pass the target ID to `lookup.genusOf`. Compare the returned genus ID with the one you're checking. If you only have the selected name, use `lookup.byName` to find candidates and resolve any ambiguity before choosing an ID. The model interprets the label; the taxonomy lookup tells you where a known taxon belongs.

## Choosing an acceptance policy

An acceptance policy controls how much model-reported support and separation from competing answers the library requires before reporting a judgment:

```ts
import { Effect } from "effect";
import { AcceptancePolicy, RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";

const conservativeMembership = Effect.gen(function* () {
  const policy = AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0.15 });
  return yield* Taxonomy.recordBelongsTo(
    RecordLabel.make("Voucher A17 | Quercus robur"),
    TaxonName.make("Fagaceae"),
    { policy },
  );
});
```

The defaults are `minimumSupport: 0.5` and `minimumMargin: 0`. Thresholds are inclusive, but an accepted answer must always have a unique lead: an exact tie remains unresolved even when the required margin is zero. Margin measures the lead over the strongest competing answer, including uncertainty and clarification choices. Both policy values must be between zero and one.

Increasing the thresholds changes what the application accepts; it does not improve the model's underlying confidence. A stricter policy will generally leave more cases unresolved; `robo-taxonomist` leaves it to users to decide what their application should do with those records—for example, retain them for review rather than dropping them from a sample summary.

## Working with collections

Use `partitionRecordsByMembership` when you want the original records separated into membership outcomes for one target. For example, keep the matching specimen IDs and the records needing review:

```ts
import { Effect } from "effect";
import { RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";

const partitionSamples = Effect.gen(function* () {
  const records = [
    { id: "A17", label: RecordLabel.make("Voucher A17 | Quercus robur") },
    { id: "B42", label: RecordLabel.make("Voucher B42 | Fagus sylvatica") },
    { id: "C09", label: RecordLabel.make("Fagaceae; genus unresolved") },
  ];
  const partition = yield* Taxonomy.partitionRecordsByMembership(
    records,
    TaxonName.make("Quercus"),
  );

  return {
    members: partition.Member.map((record) => record.id),
    outside: partition.NotMember.map((record) => record.id),
    mixed: partition.MixedMembership.map((record) => record.id),
    unresolved: partition.Undetermined.map((record) => record.id),
    targetsToReview: partition.MultipleTaxaInTarget.map(({ record, target }) => ({
      id: record.id,
      assignment: target.record,
    })),
  };
});
```

Each bucket preserves input order, repeated occurrences, and the original record. The `MultipleTaxaInTarget` bucket retains both the record and the target identified by the model. A partition with no records returns empty buckets without calling the model.

For several membership targets, `groupRecordsByTaxa` returns a partition for each target, in target order:

```ts
import { Effect } from "effect";
import { RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";

const groupSamples = Effect.gen(function* () {
  const records = [
    { id: "A17", label: RecordLabel.make("Voucher A17 | Quercus robur") },
    { id: "B42", label: RecordLabel.make("Voucher B42 | Fagus sylvatica") },
  ];
  return yield* Taxonomy.groupRecordsByTaxa(records, [
    TaxonName.make("Quercus"),
    TaxonName.make("Fagaceae"),
  ]);
});
```

The return value has a `groups` array whose entries contain `target` and `partition`. These groups can overlap: an oak record may belong to both Quercus and Fagaceae. `groupRecordsByTaxa` runs membership partitions against the supplied targets; `classifyRecords` instead assesses the offered taxa in the context of one complete panel and returns scored matches and rankings. Choose according to the question and output you need.

### Asking a question about the whole collection

If you need a collection-wide answer rather than every row, use `allRecordsBelongTo`, `anyRecordBelongsTo`, or `noRecordBelongsTo`:

```ts
import { Effect } from "effect";
import { RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";

const checkCollection = Effect.gen(function* () {
  const records = [RecordLabel.make("Quercus robur"), RecordLabel.make("Fagus sylvatica")];
  const target = TaxonName.make("Fagaceae");

  const all = yield* Taxonomy.allRecordsBelongTo(records, target);
  const any = yield* Taxonomy.anyRecordBelongsTo(records, target);
  const none = yield* Taxonomy.noRecordBelongsTo(records, target);

  return { all, any, none };
});
```

Each answer has `_tag: "Yes"`, `"No"`, or `"Undetermined"` and a `quantifier` of `"all"`, `"any"`, or `"none"`. A clarification result uses `MultipleTaxaInTarget` with that quantifier and the original target.

These questions concern whole-record membership, which means they will provide a clearest answer when that record represents only one taxonomic entity. A record describing both an oak and a bacterium, for example, does not wholly belonging to Fagaceae, even though it mentions an organism in that family. `anyRecordBelongsTo` asks whether any record object wholly belongs; it does not ask whether any subject mentioned within any record is inside the target.

Quantifiers can stop before examining every later batch once the answer is settled. With concurrency greater than one, requests in the current window can already be in flight. Separate calls to `all`, `any`, and `none` are separate operations; run just the question you need if you do not want three sets of requests. Like elsewhere in the API, empty collections are handled deterministically, without a model call; `all` and `none` return `Yes`, while `any` returns `No`.

## Running model-backed operations

The examples above construct Effect programs. Supply a `DecisionModel` layer at the application boundary, as in the opening example, and run the program there. The same configured layer can be used for comparisons, membership questions, set relations, and collection operations.

For example, to run the membership program and handle its result through Effect:

```ts
await Effect.runPromise(
  checkSample.pipe(Effect.provide(DecisionModelLive), Effect.tap(Effect.log)),
);
```

An operation that reports `Undetermined` has completed successfully. Invalid inputs and provider failures travel through the Effect error channel. Library schema validation reports `Errors.InvalidInput`, retaining the original `SchemaError` in `cause`; model-interface failures propagate unchanged as `AiError`. Validation performed with a schema's `.makeEffect` can also introduce a schema-validation failure into your larger program.

For a service or command that needs to represent failure explicitly, preserve the typed error rather than substituting an empty successful result:

```ts
import { Effect } from "effect";
import { RecordLabel, TaxonName, Taxonomy } from "robo-taxonomist";

const membershipResult = Taxonomy.recordBelongsTo(
  RecordLabel.make("Voucher A17 | Quercus robur"),
  TaxonName.make("Quercus"),
).pipe(
  Effect.match({
    onFailure: (error) => ({ status: "failed", error }),
    onSuccess: (judgment) => ({ status: "completed", judgment }),
  }),
);
```

This retains the distinction between a failed request and a completed taxonomic judgment. Choose what to log or expose from an error at your application's boundary; errors can carry supplied input or provider request and response details. Interruption and unexpected defects are also distinct from a successful `Undetermined` judgment.

### Batching and concurrency

Collection operations accept an `execution` option alongside the optional acceptance `policy`:

```ts
import {
  AcceptancePolicy,
  CollectionExecution,
  RecordLabel,
  TaxonName,
  Taxonomy,
} from "robo-taxonomist";

const records = [
  { id: "A17", label: RecordLabel.make("Voucher A17 | Quercus robur") },
  { id: "B42", label: RecordLabel.make("Voucher B42 | Fagus sylvatica") },
];
const execution = CollectionExecution.make({ batchSize: 8, concurrency: 2 });
const policy = AcceptancePolicy.make({ minimumSupport: 0.8, minimumMargin: 0.1 });

const partition = Taxonomy.partitionRecordsByMembership(records, TaxonName.make("Fagaceae"), {
  execution,
  policy,
});
```

The defaults are 16 records per batch and one active batch request within a collection operation. Both configured values must be positive integers. Larger batches reduce the number of requests but increase the amount of information and number of decisions in each request.

For classification, each record is assessed against each offered panel taxon. A batch of 16 records and 10 taxa therefore asks 160 classification decisions in one batch request. Check your chosen provider's limits when selecting a batch size. Concurrency controls active batch calls within the operation; it is not an application-wide rate limit across independently running programs. `groupRecordsByTaxa` assesses targets sequentially and applies the execution settings to each target's membership batches.

### Repeated calls and cancellation

Running the same Effect again can make new model requests. The library does not automatically cache earlier judgments, retry failed requests, or impose a spending budget. These concerns belong to the application and its configured model layer. In particular, using the same provider layer for two separate taxonomy calls does not make them one combined request.

Keep cancellation within the Effect workflow. For example, an application can give classification a two-minute deadline:

```ts
const boundedClassification = classifySample.pipe(Effect.timeout("2 minutes"));

await Effect.runPromise(boundedClassification.pipe(Effect.provide(DecisionModelLive)));
```

If the deadline expires, `Effect.timeout` interrupts the classification and fails with a typed `TimeoutError`, which the surrounding Effect program can handle. This deadline is an application choice, not a library default. For concurrent work owned by a scope, `Effect.forkScoped` ties the child fiber's lifetime to that scope; closing the scope interrupts the child and runs its cleanup.

Stopping an already dispatched network request depends on the provider and transport responding to interruption. Cancellation does not guarantee that a provider will waive charges for work already started.

Keep credentials in the environment appropriate to your application: a browser-delivered provider key is visible to the people running that browser.
