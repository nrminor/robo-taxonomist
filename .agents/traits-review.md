# Traits review decisions

This is the maintainer-approved finding ledger for [PR #31](https://github.com/nrminor/robo-taxonomist/pull/31), not a second policy store or a suppression file. Trait definitions remain in `traits/`. The reviewer does not read this ledger; reported findings still fail the CLI and CI check.

Before revisiting a finding, look for an accepted entry with the same trait and source scope. Under the README's existing invalidation rule, compare the current source and trait with the recorded revision. Reuse an acceptance only when the relevant expressions, execution boundaries, and requirement remain unchanged; record the comparison when carrying it forward. A line-number shift alone does not invalidate an acceptance. A relevant change requires reassessment; newly reported scopes are not covered by an earlier full-file inspection alone.

Continue fixing other findings while decisions are pending. A model verdict, an agent's assessment, and approval of this ledger are not maintainer approval of an individual finding. Do not add inline ignores, change enforcement, or mark pending entries accepted without explicit approval. Operational failures cannot be accepted as false positives.

The [README review gate](../README.md#repository-checks) remains authoritative for merging, including its authorized-bypass requirement. This ledger does not authorize a merge.

## Accepted findings

### Construction-binding findings at `d2980fc8`

Trait: `bind-construction-and-yields-before-calls`. Source and trait revision: `d2980fc8`. Report revision: `5fe8bff2`.

The maintainer approved these **35 reported ranges**, replying “Yep, that works for me. Please proceed”. The [approval record](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7392997979) refers to the [enumerated evidence](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7392362290).

The source inspection found no prohibited `new` or `yield` in invocation arguments in these ranges. Candidates were already bound, used as receivers rather than arguments, or executed inside deferred function bodies. Nested calls within those bodies were checked separately, including relevant immediate-invocation boundaries. This is a scoped false-positive decision, not an exemption for tests, generators, or these files as a whole.

All ranges below refer to `d2980fc8`, not current line numbers. They preserve the approved historical scope; later source changes must be assessed before reuse.

| File | Accepted ranges |
| --- | --- |
| `apps/cli/src/inputs.ts` | 1–252 |
| `apps/cli/test/classification.test.ts` | 1–371; 372–742 |
| `apps/cli/test/cli.test.ts` | 1–283 |
| `apps/cli/test/comparisons.test.ts` | 1–463 |
| `apps/cli/test/http-runtime.test.ts` | 1–244 |
| `apps/cli/test/http.test.ts` | 1–278; 835–1113 |
| `apps/cli/test/membership.test.ts` | 1–256 |
| `apps/cli/test/ncbi-lookup.test.ts` | 1–334 |
| `apps/demo/src/server/clef-model.ts` | 1–336 |
| `apps/demo/test/contract.test.ts` | 1–346 |
| `apps/demo/test/credentials.test.ts` | 1–171 |
| `apps/demo/test/fixture-fetch.ts` | 1–127 |
| `apps/demo/test/live-classify.test.ts` | 1–392 |
| `apps/demo/test/panel-results.test.ts` | 1–298 |
| `apps/demo/test/route.test.ts` | 1–362; 363–724 |
| `src/TaxonLookupLayers/NcbiDump.ts` | 1–366 |
| `test/classify-records.test.ts` | 689–918 |
| `test/collection-membership.test.ts` | 1–299; 898–1197; 1198–1496; 1497–1796; 1797–2095; 2096–2395 |
| `test/rank-comparison.test.ts` | 250–498; 499–747; 748–997 |
| `test/taxon-judgments.test.ts` | 316–630; 631–945; 946–1260 |
| `test/taxon-set.test.ts` | 361–720; 721–1080; 1081–1441 |

At `16847a3a`, an [agent reconciliation](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343) carried 29 of the then-reported construction findings under this approval after comparing relevant syntax and execution boundaries. That was not approval of additional scopes. Neither 35 nor 29 is a current repository-wide resolved count.

### Full-report reconciliation at `414e418b`

The full report contains **56 findings: 25 carried acceptances and 31 unresolved entries**. All 25 carried entries concern `bind-construction-and-yields-before-calls`; the unresolved entries are the five pending construction decisions below and 26 findings under other traits. The additional panel outcome proposal below is one of those 26, not a 57th finding.

This is an agent comparison under the existing approval, not a new maintainer decision. Trait definitions are unchanged from `16847a3a`. Among the carried files, subsequent edits only added a blank line in classification and removed imports and a bound expected-value encoding in membership's reported scope. The membership replacement is a string literal: it introduces no invocation, construction, yield, or execution boundary. Other carried files are unchanged from that reconciliation. The source comparison against `d2980fc8` confirms the membership scope introduces no new construction behavior. No approval is inferred for other ranges in those files.

| File | Carried ranges in the current report |
| --- | --- |
| `apps/cli/src/inputs.ts` | 1–252 |
| `apps/cli/test/classification.test.ts` | 1–371; 372–743 |
| `apps/cli/test/http-runtime.test.ts` | 1–245 |
| `apps/cli/test/http.test.ts` | 1–278; 835–1113 |
| `apps/cli/test/membership.test.ts` | 1–249 |
| `apps/cli/test/ncbi-lookup.test.ts` | 1–334 |
| `apps/demo/src/server/clef-model.ts` | 1–336 |
| `apps/demo/test/credentials.test.ts` | 1–171 |
| `apps/demo/test/fixture-fetch.ts` | 1–127 |
| `apps/demo/test/live-classify.test.ts` | 1–392 |
| `apps/demo/test/route.test.ts` | 1–362; 363–725 |
| `src/TaxonLookupLayers/NcbiDump.ts` | 1–366 |
| `test/classify-records.test.ts` | 689–918 |
| `test/collection-membership.test.ts` | 898–1197; 1497–1796; 2096–2395 |
| `test/taxon-judgments.test.ts` | 316–630; 631–945; 946–1260 |
| `test/taxon-set.test.ts` | 361–720; 721–1080; 1081–1441 |

The five pending construction scopes still appear in this report. Their files are unchanged since the respective assessments below. Previously accepted scopes absent from the latest report do not contribute to the carried count.

### Focused set-test review at `f5f3dbc1`

The later review of `test/taxon-set.test.ts` reports six findings: three construction findings at 373–745, 746–1118, and 1119–1491; two inconclusive spacing entries at 373–745 and 746–1118; and the owning-guard finding at 1–372 recorded below. This focused report does not establish a new repository-wide unresolved count.

The construction entries carry the existing approval after source comparison: their original text is covered by the historical accepted ranges, and the added fixed criteria matchers and probability literals introduce no `new` or `yield`. Full-file reassessment found yields in generator bodies, not call arguments, and constructors bound or thrown rather than passed as arguments. This does not extend acceptance to either spacing entry or the guard finding. The spacing entries remain unresolved; source review identified possible boundaries between independent yield-and-assert pairs at 878–904 and 948–966.

## Pending decisions

These are proposals, **not accepted findings**. This section tracks explicit adjudication requests, not the complete violation backlog. Findings absent from this ledger are not implicitly accepted.

| Source revision | Trait | File and reported range | Evidence and status |
| --- | --- | --- | --- |
| `296f39b0` | `bind-construction-and-yields-before-calls` | `apps/cli/test/cli.test.ts:1–274` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7395011396): the added yielded expectation is bound before consumption. Fresh approval requested; the earlier acceptance is not used as proof for the added expression. |
| `296f39b0` | `bind-construction-and-yields-before-calls` | `apps/cli/test/comparisons.test.ts:458–915` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7395011396): no `new` expressions; yields occur in generator bodies outside call arguments. This newly reported scope is not covered by the earlier acceptance. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `apps/cli/test/http-runtime.test.ts:246–490` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields and a constructor used as a receiver. Approval requested but not recorded. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:300–598` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields, including the expression crossing the reported range boundary. Approval requested but not recorded. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `test/taxon-judgments.test.ts:1–315` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields, no `new`. Approval requested but not recorded. |
| `414e418b` | `represent-outcomes-as-algebraic-values` | `apps/demo/test/panel-results.test.ts:299–597` | Agent assessment: lookup unwraps at 299–309 and 324–333 assert fixture presence; failure inspections at 495–496 and 535–536 are assertions. Simulated provider failures at 487 and 530 retain `Effect.fail`. Deferred completion uses a void value, not a sentinel protocol. Proposed false positive; no maintainer approval recorded. |
| `f5f3dbc1` | `prefer-owning-variant-guards` | `test/taxon-set.test.ts:1–372` | Agent assessment after approved replacements: TaxonSet checks use owning schema guards; `Decision.Classify` uses the permitted `Predicate.isTagged` fallback because no owning guard is supplied. Generic throws fail test assertions, as expressly permitted. No remaining violation identified. Approval of the source changes is not acceptance of this reported finding; maintainer adjudication remains pending. |

## Maintaining this ledger

For each acceptance, record the trait name, source and trait revision, exact reviewed scope, evidence, and explicit maintainer approval reference. Keep the original approval separate from later agent reassessment. Record a stale or superseded scope rather than silently broadening it. Preserve raw model findings: acceptance resolves the review decision, not the machine verdict.

The two callback-wording experiments were abandoned without changing the retained trait. Both preserved correct classification of the four small controls, but neither cleared the two original real-file findings. No acceptance or template amendment resulted from those experiments.
