# Traits review decisions

This ledger records the maintainer's decisions for [PR #31](https://github.com/nrminor/robo-taxonomist/pull/31) and subsequent reassessments. It is not a second policy store or a suppression file. Trait definitions remain in `traits/`. The reviewer does not read this ledger; reported findings still fail the CLI and CI check.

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

## Final full review at `929566c8`

The full PR review assessed **36 files and reported 54 findings in 24 files: 20 carried acceptances and 34 newly approved scoped resolutions, with zero unresolved findings**. The newly approved set comprises nine construction findings and 25 other findings. Source and trait definitions are pinned to `929566c8`; this section does not approve future changes or general exceptions. The raw model report still fails the CLI and CI check.

The maintainer explicitly selected **“Approve P01–P34 (Recommended)”** in response to the revision-scoped adjudication question on December 4, 2026. The [approval record](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7421097596) identifies the [immutable request packet](https://github.com/nrminor/robo-taxonomist/blob/43c8351acec0/.agents/traits-review.md#pending-adjudication-packet). This approval resolves the individual findings below; it is not a trait amendment or blanket exemption.

Full offline verification passed on `b2014f13`: 971 tests, 26 lint-rule test files, formatting, lint, types, Knip, consumer checks, and builds. The only source change in `929566c8` is one blank line; formatting passed again, and the full live report was rerun at that revision. Source review and syntax inspection support these proposals; they do not make the failing model check pass.

### Carried construction acceptances

These 20 entries retain the original approval after comparison with the recorded reconciliations. Line shifts and previously revalidated constructor qualification do not invalidate an acceptance. The fixed-fixture replacements introduce no new `new` or `yield` evaluation in invocation arguments or immediate-execution boundaries; removed construction/encoding expressions do not create a new prohibited expression. Added bound yields and previously unapproved scopes are instead listed as pending below.

| File | Current carried range |
| --- | --- |
| `apps/cli/src/inputs.ts` | 1–252 |
| `apps/cli/test/http-runtime.test.ts` | 1–245 |
| `apps/cli/test/membership.test.ts` | 1–249 |
| `apps/cli/test/ncbi-lookup.test.ts` | 1–334 |
| `apps/demo/src/server/clef-model.ts` | 1–336 |
| `apps/demo/test/contract.test.ts` | 1–346 |
| `apps/demo/test/credentials.test.ts` | 1–171 |
| `apps/demo/test/fixture-fetch.ts` | 1–127 |
| `apps/demo/test/route.test.ts` | 1–363 |
| `apps/demo/test/route.test.ts` | 364–726 |
| `src/TaxonLookupLayers/NcbiDump.ts` | 1–366 |
| `test/classify-records.test.ts` | 689–918 |
| `test/collection-membership.test.ts` | 898–1197 |
| `test/collection-membership.test.ts` | 1497–1796 |
| `test/collection-membership.test.ts` | 2096–2395 |
| `test/taxon-judgments.test.ts` | 338–675 |
| `test/taxon-judgments.test.ts` | 1013–1350 |
| `test/taxon-set.test.ts` | 408–814 |
| `test/taxon-set.test.ts` | 815–1221 |
| `test/taxon-set.test.ts` | 1222–1629 |

### Accepted adjudication packet

Whole-file syntax review of the construction requests found no `new` or `yield` evaluated in invocation arguments; callback/generator bodies and chunk-crossing expressions were inspected separately. For the other traits, the table records why the observed code satisfies the specific rule. Every row P01–P34 is accepted only under the explicit approval above. The raw verdict column preserves the model result, not the adjudication outcome.

| ID | Trait | Reported scope | Raw verdict | Source assessment |
| --- | --- | --- | --- | --- |
| P01 | `bind-construction-and-yields-before-calls` | `apps/cli/test/classification.test.ts:1–372` | violation | New JSON fixture decoding is bound with `const expectedPanel = yield* TestJson.decode(...)` before use. The changed range needs fresh approval; no yield executes in invocation arguments. |
| P02 | `keep-wire-expectations-independent` | `apps/cli/test/classification.test.ts:1–372` | inconclusive | Empty and unranked output expectations use independently parsed JSON, with literal tags, absent support, framing, and request counts checked. The test crossing the chunk boundary was reviewed in full; the later Empty-panel oracle was also made independent. |
| P03 | `bind-construction-and-yields-before-calls` | `apps/cli/test/cli.test.ts:1–274` | violation | Previously requested at `296f39b0`: the added yielded expectation is bound before consumption. The current file is unchanged since that assessment. |
| P04 | `bind-construction-and-yields-before-calls` | `apps/cli/test/comparisons.test.ts:458–915` | violation | Previously requested at `296f39b0`: no `new` expressions; yields execute in generator bodies outside invocation arguments. The current file is unchanged since that assessment. |
| P05 | `bind-construction-and-yields-before-calls` | `apps/cli/test/http-runtime.test.ts:246–490` | violation | Previously requested at `16847a3a`: generator-body yields and a constructor used as a receiver, not an argument. Deferred bodies were inspected separately. |
| P06 | `bind-construction-and-yields-before-calls` | `apps/cli/test/http.test.ts:1–282` | violation | This range extends beyond the original 1–278 approval. Full syntax review found bound values and deferred generator-body yields, not argument-evaluated construction or yields. |
| P07 | `bind-construction-and-yields-before-calls` | `apps/cli/test/http.test.ts:283–565` | violation | Newly reported scope. Document values such as `oak` are bound before use; yields are in generator bodies, not invocation arguments. |
| P08 | `bind-construction-and-yields-before-calls` | `apps/cli/test/http.test.ts:848–1130` | violation | New `response.json` and independent JSON-decoding yields bind `json` and `expectedJson` before comparison. The changed expressions require fresh approval. |
| P09 | `keep-wire-expectations-independent` | `apps/cli/test/http.test.ts:848–1130` | violation | The identifier-only clarification makes one `decoded-and-response` request. Its raw JSON is compared with a handwritten complete expectation and explicitly lacks metadata and curator. The additional constructor comparison checks the decoded domain result, not the wire oracle. |
| P10 | `make-tracked-files-earn-their-place` | `apps/cli/test/membership.test.ts:1–249` | inconclusive | Owns membership command, stdin/file, provider, and output contracts not duplicated by CLI command-discovery tests; consumed by the CLI test configuration. |
| P11 | `separate-fixed-shapes-from-runtime-collections` | `apps/demo/src/components/demo.tsx:1–267` | violation | `Struct.omit` and `Struct.assign` update the fixed request schema. Panel identifiers are field values, not runtime field names or dictionary keys. |
| P12 | `space-control-flow-by-phase` | `apps/demo/src/components/demo.tsx:1–267` | violation | Setup, commit effect, and rendering have visible boundaries. The small InitialReader read/effect pair is one operation; padding it would not expose an independent phase. |
| P13 | `space-control-flow-by-phase` | `apps/demo/src/server/clef-model.ts:1–336` | violation | Validation, encoding, transport/status checks, decoding, and return are already separated. Adjacent wire/received statements belong to the same decoding operation. |
| P14 | `make-tracked-files-earn-their-place` | `apps/demo/test/browser-setup.ts:1–10` | inconclusive | Explicitly consumed by `apps/demo/vitest.config.ts`; shares global CSS loading and React/storage/theme cleanup across browser tests. It is authored setup, not generated or personal state. |
| P15 | `keep-wire-expectations-independent` | `apps/demo/test/contract.test.ts:1–346` | violation | The confidence fixture uses independently parsed Undetermined JSON. Encoded failures have literal tag/field checks. Malformed retry delays are authored independently; Infinity deliberately remains a JavaScript value so the rejection case is preserved. |
| P16 | `space-control-flow-by-phase` | `apps/demo/test/contract.test.ts:1–346` | inconclusive | Independent decode and encode checks are now separated. Within each check, the decode/read and assertions form one operation; no further independent phase requiring separation was identified. |
| P17 | `space-control-flow-by-phase` | `apps/demo/test/live-classify.test.ts:394–787` | inconclusive | Cache, focused-request, and cached-broad scenarios now have explicit boundaries. Each response read remains together with its associated status/count assertions. |
| P18 | `represent-outcomes-as-algebraic-values` | `apps/demo/test/panel-results.test.ts:299–597` | violation | Lookups unwrap expected test fixtures; throws fail assertions. Provider failure simulations use `Effect.fail`. Deferred void completion coordinates execution rather than representing a success/failure sentinel. |
| P19 | `make-tracked-files-earn-their-place` | `apps/demo/test/request-failure.test.tsx:1–359` | inconclusive | Included by the browser test project; covers failure guidance, retry policy, request payloads, and secret-safe errors rather than merely duplicating retained-display tests. |
| P20 | `space-control-flow-by-phase` | `apps/demo/test/request-failure.test.tsx:1–359` | inconclusive | Panel selection, observed failure, retry, and request inspection form an intentionally interleaved interaction/verification sequence. No additional independent phase was identified that warrants another gap. |
| P21 | `make-tracked-files-earn-their-place` | `apps/demo/test/route.test.ts:1–363` | inconclusive | Included by the demo node test project; owns HTTP status, redaction, refresh/cache, malformed-input, cancellation, and POST contracts. Documented setup and configured dependencies were inspected; no fresh-checkout execution is claimed by this assessment. |
| P22 | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:300–598` | violation | Previously requested at `16847a3a`: generator-body yields, including the expression crossing the chunk boundary, do not execute as invocation arguments. |
| P23 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:1797–2095` | inconclusive | Deferred releases form one ordered concurrent-execution choreography. Joining the computation and asserting results are already separated; splitting each release would fragment that operation. |
| P24 | `keep-effect-import-names` | `test/rank-comparison.test.ts:250–499` | inconclusive | Array and Record are unaliased Effect imports. The reported uses are Effect APIs, not unqualified native globals. |
| P25 | `represent-outcomes-as-algebraic-values` | `test/rank-comparison.test.ts:250–499` | violation | Tests consume Effect outcomes and assert returned judgment variants. Fixture-presence assertions are not an application expected-error protocol. |
| P26 | `bind-construction-and-yields-before-calls` | `test/taxon-judgments.test.ts:1–337` | violation | The earlier pending 1–315 scope now has a different report boundary. Whole-file syntax review found generator-body yields outside invocation arguments; the scope remains a fresh approval request. |
| P27 | `space-control-flow-by-phase` | `test/taxon-judgments.test.ts:1–337` | inconclusive | Setup, request inspection, and returned-judgment checks are separated. Adjacent assertions inspect one request or result; the test crossing the range boundary was reviewed in full. |
| P28 | `separate-fixed-shapes-from-runtime-collections` | `test/taxon-judgments.test.ts:338–675` | violation | Probability fixtures and finite judgment labels are fixed shapes; `Struct.assign` merges known overrides. The following test's fixed schema setup was inspected across the boundary. No runtime Record operations remain in this file. |
| P29 | `space-control-flow-by-phase` | `test/taxon-judgments.test.ts:338–675` | inconclusive | Target-node and zero-name tests separate graph setup, request verification, response, and result checks. The following test's schema and fixture bindings are also separated. |
| P30 | `separate-fixed-shapes-from-runtime-collections` | `test/taxon-judgments.test.ts:1013–1350` | violation | `scalarLayer` accepts only identity, containment, or record0; its computed field is a finite provider fixture, not an internal dictionary lookup. Other overrides use fixed fields. No runtime Record operations remain in this file. |
| P31 | `space-control-flow-by-phase` | `test/taxon-judgments.test.ts:1013–1350` | inconclusive | Await/interrupt/exit assertions form one interruption sequence; exit/cause inspection is likewise cohesive. Classification guards, reads, and their assertions consume one request. |
| P32 | `test-observable-behavior` | `test/taxon-judgments.test.ts:1013–1350` | violation | Tests assert actual missing-answer errors, interruption and call counts, defect causes, transmitted state/instructions/criteria, and returned membership/identity/containment judgments. The field loop uses a fixed nonempty list and is not the sole behavioral assertion. |
| P33 | `separate-top-level-definitions` | `test/taxon-set.test.ts:1–407` | violation | ProviderAnswers, relationQuestion, operations, probability fixtures, relationProbabilities, and relationLayer have definition boundaries. Related constants form compact units as permitted by the trait. |
| P34 | `space-control-flow-by-phase` | `test/taxon-set.test.ts:1222–1629` | violation | The identified gap between encoded-state verification and reading the question was added in `929566c8`. Other reviewed interruption/cause sequences are cohesive operations; no remaining missing phase boundary was identified. |

Acceptance of these exact rows resolves the current full report's outstanding review decisions. It does not suppress findings, alter a trait, authorize a protected-check bypass, mark the PR ready, merge, select a version, or publish a release. Earlier requests below remain as provenance; current approvals supersede overlapping requests only at the approved source revision, not retroactively. Absence from this latest report is not an implicit acceptance.

## Earlier pending requests

These historical requests record their status when raised, not the current unresolved count. The accepted packet above resolves the overlapping current construction and panel-outcome scopes at `929566c8`. The earlier owning-guard finding is absent from that report and has no retroactive acceptance. Findings absent from this ledger are not implicitly accepted.

| Source revision | Trait | File and reported range | Evidence and status |
| --- | --- | --- | --- |
| `296f39b0` | `bind-construction-and-yields-before-calls` | `apps/cli/test/cli.test.ts:1–274` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7395011396): the added yielded expectation is bound before consumption. Fresh approval requested; the earlier acceptance is not used as proof for the added expression. |
| `296f39b0` | `bind-construction-and-yields-before-calls` | `apps/cli/test/comparisons.test.ts:458–915` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7395011396): no `new` expressions; yields occur in generator bodies outside call arguments. This newly reported scope is not covered by the earlier acceptance. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `apps/cli/test/http-runtime.test.ts:246–490` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields and a constructor used as a receiver. Approval requested but not recorded. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:300–598` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields, including the expression crossing the reported range boundary. Approval requested but not recorded. |
| `16847a3a` | `bind-construction-and-yields-before-calls` | `test/taxon-judgments.test.ts:1–315` | [Source assessment](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7393259343): generator-body yields, no `new`. Approval requested but not recorded. |
| `414e418b` | `represent-outcomes-as-algebraic-values` | `apps/demo/test/panel-results.test.ts:299–597` | Agent assessment: lookup unwraps at 299–309 and 324–333 assert fixture presence; failure inspections at 495–496 and 535–536 are assertions. Simulated provider failures at 487 and 530 retain `Effect.fail`. Deferred completion uses a void value, not a sentinel protocol. Proposed false positive; no maintainer approval recorded. |
| `f5f3dbc1` | `prefer-owning-variant-guards` | `test/taxon-set.test.ts:1–372` | Agent assessment after approved replacements: TaxonSet checks use owning schema guards; `Decision.Classify` uses the permitted `Predicate.isTagged` fallback because no owning guard is supplied. Generic throws fail test assertions, as expressly permitted. No remaining violation identified. Approval of the source changes is not acceptance of this reported finding; maintainer adjudication remains pending. |

## PR #35 decisions at `88042fa6`

The [maintainer's review](https://github.com/nrminor/robo-taxonomist/pull/35#issuecomment-8160479367) resolved the **53 numbered findings** below: 51 scoped false positives and two corrections. Each decision applies only to the source revision, file range and trait listed in its row. The trait tree was `032b76edb3c3f870cfa17ce7c00eddbeec7d7a7d` throughout.

| Source | Decision |
| --- | --- |
| `63976a13` | M01–M02 and M05–M15 accepted as false positives. M03 and M04 corrected at `88042fa6`. |
| `f150c2a7` | M16–M34 accepted as false positives, including the graph invariant in M20. |
| `9227993f` | M35–M53 accepted as false positives. Only this ledger changed between `9227993f` and `88042fa6`. |

For M03, `src/taxonomy/Membership.ts:232,353` reads the validated clarification score and answer outside both policy interpreters. For M04, `src/taxonomy/MembershipPartition.ts:47,50` uses `Array.forEach` for both ordered bucket passes.

At `88042fa6`, [CI passed](https://github.com/nrminor/robo-taxonomist/actions/runs/52359294387). The [manual Traits review](https://github.com/nrminor/robo-taxonomist/actions/runs/52359305627) failed with the same 16 violations and three inconclusive findings as M35–M53, matching each file, range, trait and verdict. These decisions do not change that status, authorize a bypass or waive the five intermediate reports recorded below.

## Membership assessment at `63976a13`

The review of `62038fe3..63976a13` covered seven TypeScript files and exited 1: **13 violations and two inconclusive findings**. Source and traits are pinned to `63976a13`. The table records the evidence considered in the maintainer's review. The two inconclusive findings are marked below; all others are reported violations.

| ID | Trait | Reported scope | Reassessment |
| --- | --- | --- | --- |
| M01 | `document-exports-in-project-style` | `src/index.ts:1–106` | The new group and its declarations have JSDoc and `@since 0.9.0`. The other groups have documentation at their declarations or re-exports. A second reviewer checked the new documentation and example. |
| M02 | `prefer-direct-types` | `src/taxonomy/Membership.ts:1–388` | The prepared target, batch and answer have named types. `WithTarget` preserves the caller's record only on the judgment carrying a taxon. The mapped criteria type checks the exact decision labels. |
| M03 | `separate-fixed-shapes-from-runtime-collections` | `src/taxonomy/Membership.ts:1–388` | Decision requires keyed criteria and questions. Assignments use generated numeric suffixes. `Struct.get` reads the corresponding required fields on validated answers and probabilities. Records, answers and target nodes stay ordered. Review whether these reads fit the external contract boundary. |
| M04 | `prefer-effect-array-helpers` | `src/taxonomy/MembershipPartition.ts:1–246` | Assessment uses Effect array operations. The existing loops at 241–265 populate five mutable buckets in one pass over paired batches. |
| M05 | `bind-construction-and-yields-before-calls` | `src/taxonomy/MembershipPartition.ts:247–492` | Constructors are returned directly. The partition and grouping generators bind the yielded results before consuming them. |
| M06 | `make-tracked-files-earn-their-place` | `src/taxonomy/MembershipQuantifiers.ts:1–415` | Inconclusive. This existing module owns grouped support and short-circuiting. Only its projection of batch answers changed. |
| M07–M13 | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:340–678; 679–1017; 1018–1357; 1358–1696; 1697–2035; 2036–2374; 2375–2714` | Whole-file syntax inspection found no `new` or `yield` evaluated in arguments, including across range boundaries. The 192 yields execute in generators and the seven constructors are bound or thrown. See the scope comparison below. |
| M14 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:1018–1357` | Inconclusive. The tests now separate initial observations, release of blocked calls, and result checks. The consecutive deferred releases and waits impose a single completion order. |
| M15 | `name-effect-schema-field-types` | `test/fixtures/consumer/contracts.ts:571–760` | This unchanged section tests the types consumers actually receive. Comparing projected fields to independent expectations detects a wrong field type; substituting the expected schema for both sides would not. |

For M10, M12 and M13, the corresponding earlier lines are `1060–1396`, `1726–2062` and `2063–2395` in `test/collection-membership.test.ts` at `d2980fc8`. They fall within the [approved construction ranges](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7392997979). The trait is unchanged. Qualifying `ProviderAnswers.Classify`, adding blank lines and adding the invalid assessment call at 2045 did not change any constructor, yield or enclosing execution boundary. This comparison does not cover M07–M09 or M11, which include new yields or previously uncovered lines.

Earlier local reviews also failed. These scopes remain recorded separately; absence in a later report is not approval.

- `362ee851` (18): M01 at 1–104; M02–M03 plus construction binding and export documentation in `Membership.ts` at 1–366; M04 plus direct types at 1–244; M05 at 245–489; M06 unchanged; test construction binding at 1–335 and each 335-line range from 671 through 2680; inconclusive test spacing at 1006–1340; M15 at 570–759. The revision used computed return types and `Record.get`. The revised code names the types, reads validated decision fields directly and documents the judgment schema and type separately.
- `0a5e3b4d` (16): M01–M06 and M15 unchanged; test construction binding in each 337-line range from 675 through 2696; test spacing at 1012–1348, 1349–1685 (inconclusive) and 2360–2696. Only blank lines changed afterwards, separating coordination, interruption, independent assertions and rerun setup.

## Membership cleanup at `f150c2a7`

Local review for [PR #35](https://github.com/nrminor/robo-taxonomist/pull/35): base `62038fe3`, source `f150c2a74b910e25b44e60655686c6dffe78c10b`. The trait definitions are unchanged from the base. The isolated workspace failed Varlock validation after the offline checks passed. Running the same reviewer separately with explicit revisions covered eight TypeScript files and exited 1: **16 violations and three inconclusive findings**. The scopes are reviewer chunks, not exact defect locations. Unmarked verdicts are violations. No approval is inferred from a design decision, a correction or a later report.

| ID | Trait | Reported scope | Reassessment |
| --- | --- | --- | --- |
| M16 | `document-exports-in-project-style` | `src/index.ts:1–106` | Same source and traits as M01. The new re-exports and their declarations document the result, evidence and calls at 0.9.0. |
| M17 | `make-tracked-files-earn-their-place` | `src/Taxonomy.ts:1–76` | Inconclusive. This is the existing `Taxonomy` namespace exported by `src/index.ts:56`. It now routes assessment separately from partitioning. |
| M18–M19 | `document-exports-in-project-style` | `src/taxonomy/Membership.ts:1–223; 224–446` | The judgment schema and type have separate introduction tags. `recordBelongsTo` documents the overload group. Internal exports have JSDoc without public introduction tags. A separate reviewer checked the changed documentation. The exported assessment example compiled to declarations and ran with a synthetic model from the packed root on Effect 4.0.0 and 4.2.0. |
| M20 | `represent-outcomes-as-algebraic-values` | `src/taxonomy/Membership.ts:1–223` | Input failures use `InvalidInput` or the graph compiler's typed failure. The existing `Option.getOrThrow` at 164 asserts a graph invariant: `TaxonSetGraph.intern` records each node ID before `collectTaxa` traverses those same objects. A missing ID would indicate a compiler defect, not an expected lookup miss. |
| M21–M22 | `separate-fixed-shapes-from-runtime-collections` | `src/taxonomy/Membership.ts:1–223; 224–446` | `prepareTarget` and `makeMembershipBatchQuestion` assign generated labels and IDs directly into the required provider shapes. The only `Struct.get` reads are a validated score in `readSupport` (233) and a validated answer in `decideBatch` (334). `Struct.assign` adds fixed hint fields. Neither policy interpreter looks up dynamic fields. |
| M23–M29 | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:1–358; 717–1074; 1075–1433; 1434–1791; 1792–2150; 2151–2508; 2509–2867` | A whole-file syntax walk found no argument-evaluated `new` or `yield`. All 193 yields occur in generator bodies. The seven constructors are bound or thrown. Controls with both prohibited forms were detected. |
| M30 | `keep-effect-import-names` | `test/collection-membership.test.ts:717–1074` | `Array` and `Record` are unaliased Effect imports at 3–17. Their calls use Effect helpers. `Schema.String` is not the native `String` constructor. |
| M31 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:1–358` | Inconclusive. Setup, the mock response and result checks are separate. At 302–306, counting and inspecting one request are adjacent. At 353–363, model guards narrow the two answers immediately before their comparison. |
| M32 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:1075–1433` | Inconclusive. Initial observations, release and final assertions are separated. Each release and join is one synchronization step. The signal and wait coordinate the same barrier. |
| M33 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:2509–2867` | The revised tests separate failure, interruption, fresh execution, target identity and partition checks. Adjacent signals and waits establish a single ordering. The report still flags this range after the spacing changes. |
| M34 | `name-effect-schema-field-types` | `test/fixtures/consumer/contracts.ts:571–760` | Same source as M15. These assertions compare consumer-visible field types with independent expectations, including recursive records and errors. They do not define model fields. |

M27 corresponds to lines 1364–1709 at `d2980fc8`, within the [earlier construction ranges](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7392997979). The trait is unchanged. Qualifying `ProviderAnswers.Classify`, adding spacing and adding an assessment callback without `new` or `yield` did not change the relevant expressions or their execution boundaries. This comparison does not extend to the other six scopes: they include previously uncovered lines, new yields or changed decoding expressions.

Three intermediate reports also exited 1. The final PR #35 review below records their disposition. All three reported the same `src/index.ts`, `src/Taxonomy.ts`, `src/taxonomy/Membership.ts` and `test/fixtures/consumer/contracts.ts` findings listed above. The following ranges refer to `test/collection-membership.test.ts` unless named otherwise.

- `d00cfb07` (17 violations, five inconclusive): construction binding at 1–353, 708–1061, 1062–1415, 1416–1769, 1770–2123, 2124–2477 and 2478–2831. Spacing was inconclusive at 1–353, 1416–1769, 1770–2123 and 2478–2831. Both spacing and fixed shapes were violations at 1062–1415. `src/taxonomy/MembershipPartition.ts:1–313` also reported `prefer-effect-array-helpers`. The next revision used `Array.forEach` for both ordered bucket passes, decoded the two expected questions with a fixed schema, retained the exact key-order assertion and separated synchronization from assertions.
- `7547b8d9` (14 violations, four inconclusive): construction binding at 1–356, 713–1068, 1425–1780, 1781–2136, 2137–2492 and 2493–2848. `keep-effect-import-names` at 713–1068 concerns unaliased Effect `Array` and `Record`; `Schema.String` is not a use of the native global. Spacing was inconclusive at 1069–1424, 1425–1780 and 2493–2848. The next revision separated interruption, failure and rerun checks, reused the paired question schema and verified the exported assessment example with declaration emit.
- `bb13f94b` (16 violations, two inconclusive): construction binding at 1–356, 714–1070, 1071–1427, 1428–1784, 1785–2141, 2142–2498 and 2499–2855. Import names at 714–1070 as above. Spacing was inconclusive at 1785–2141 and a violation at 2499–2855. After a second review, the only changes were 12 blank lines separating group reads, identity checks, synchronization and rerun assertions.

## Membership scan at `9227993f`

[PR #35](https://github.com/nrminor/robo-taxonomist/pull/35), base `62038fe3`, source `9227993fa0ebe564cce5ab3136ba8d9f33aeb494`. The trait tree `032b76ed` is unchanged from the base. `mise run check` passed its offline stages but stopped at Varlock validation. A separate review with explicit revisions covered eight TypeScript files and exited 1: **16 violations and three inconclusive findings**. The report gives ranges, not exact locations. Unmarked findings are violations. This run did not report M20. Its resolution comes from the maintainer's review above.

| ID | Trait | Reported scope | Reassessment |
| --- | --- | --- | --- |
| M35 | `document-exports-in-project-style` | `src/index.ts:1–106` | Unchanged since M16. The assessment group and the individual declarations document the new exports at 0.9.0. |
| M36 | `make-tracked-files-earn-their-place` | `src/Taxonomy.ts:1–76` | Inconclusive. The base already tracks this file. It exposes the `Taxonomy` namespace through `src/index.ts:56`. |
| M37–M38 | `document-exports-in-project-style` | `src/taxonomy/Membership.ts:1–235; 236–470` | The judgment schema and type have separate introduction tags. A second reviewer checked the changed `scan` docstring against both callers and nearby exports. It describes ordered results and projection before collection. `scan` is internal, not a root or `Taxonomy` export. |
| M39 | `prefer-direct-types` | `src/taxonomy/Membership.ts:1–235` | `ScientificNameRecord` now derives from its own schema. `RecordOfTarget` distinguishes a name, a record and a set, including `TaxonSet<never>`. `WithTarget` preserves the caller's record on just the variant carrying a taxon. Packed declaration checks passed on Effect 4.0.0 and 4.2.0. |
| M40–M41 | `separate-fixed-shapes-from-runtime-collections` | `src/taxonomy/Membership.ts:1–235; 236–470` | The two generated-key assignments build provider criteria and questions at 169 and 187. The two `Struct.get` calls read a validated clarification score at 232 and answer at 353. `Struct.assign` at 343 adds fixed hint fields. Neither policy interpreter reads a generated key. |
| M42–M48 | `bind-construction-and-yields-before-calls` | `test/collection-membership.test.ts:1–359; 719–1077; 1078–1437; 1438–1796; 1797–2156; 2157–2515; 2516–2875` | Whole-file syntax inspection found no argument-evaluated `new` or `yield` among seven constructors and 193 yields. Controls detected both prohibited forms. The new case at 1631–1638 adds neither expression. |
| M49 | `keep-effect-import-names` | `test/collection-membership.test.ts:719–1077` | `Array` and `Record` are the unaliased Effect imports at 3–17. `Schema.String` is a schema, not the native constructor. |
| M50–M51 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:1078–1437; 1438–1796` | Both inconclusive. The first range separates observations, release and final checks. Each release and join controls one barrier. In the second, the new row is test data. The test separates setup, answer construction, model setup, evidence, record judgment and quantifier checks at 1700–1745. |
| M52 | `space-control-flow-by-phase` | `test/collection-membership.test.ts:2516–2875` | The same test bodies as M33 separate failure, interruption, fresh execution and result checks. The signal and wait at 2558–2559 coordinate one fault. The release and join at 2627–2628 finish the independent operation. |
| M53 | `name-effect-schema-field-types` | `test/fixtures/consumer/contracts.ts:571–760` | Unchanged since M34. The assertions at 681 and 695 compare the actual exported error and nested record fields to independent expectations. They do not define schema fields. |

M46 maps to lines 1361–1707 at `d2980fc8`, within the [previously approved construction ranges](https://github.com/nrminor/robo-taxonomist/pull/31#issuecomment-7392997979). The trait is unchanged. The diff qualifies `ProviderAnswers.Classify`, adds spacing and adds a callback without `new` or `yield` at 2049–2052. It does not change the relevant expressions or their execution boundaries. This comparison does not cover the other six ranges.

## Final PR #35 review at `c4f7ba10`

The [maintainer's final decision](https://github.com/nrminor/robo-taxonomist/pull/35#issuecomment-8160661110) resolves the five intermediate reports above. The trait tree was `032b76edb3c3f870cfa17ce7c00eddbeec7d7a7d` throughout. The counts below refer to reported occurrences, not distinct defects.

| Revision | Repeated decisions | Corrected | Accepted false positives |
| --- | --- | ---: | ---: |
| `362ee851` | M06, M15 | 7 | 9 |
| `0a5e3b4d` | M01–M06, M15 | 3 | 6 |
| `d00cfb07` | M16–M22, M34 | 6 | 8 |
| `7547b8d9` | M16–M22, M34 | 2 | 8 |
| `bb13f94b` | M16–M22, M34 | 2 | 8 |

- **33 repeats:** 32 findings cover identical files and ranges. For M15, `test/fixtures/consumer/contracts.ts:570–759` at `362ee851` matches lines 571–760 at `63976a13` exactly.
- **20 corrections:** the diffs address six documentation, typing, provider and iteration findings from `362ee851`, the paired question and partition iteration findings from `d00cfb07`, and 12 test-spacing ranges. The revised tests separate synchronization, observations, interruption and rerun checks.
- **39 scoped false positives:** the decision lists the exact ranges. Whole-file syntax checks found no argument-evaluated `new` or `yield` in the 35 construction-binding scopes. Both positive controls fired. The two import findings concern unaliased Effect `Array` and `Record`. The unchanged spacing ranges in `test/collection-membership.test.ts` keep one request check together at `d00cfb07:1–353` and coordinate one batch window at `7547b8d9:1069–1424`.

Only this ledger changed between `9227993f` and `c4f7ba10`. At `c4f7ba10`, [CI passed](https://github.com/nrminor/robo-taxonomist/actions/runs/52360608204) and the [manual review](https://github.com/nrminor/robo-taxonomist/actions/runs/52360612583) failed with exactly M35–M53 again. The earlier approvals apply unchanged. With zero unresolved findings, the maintainer authorized a one-time bypass for `c4f7ba10` into `62038fe3`. Merge `41c91289` has the reviewed tree. The bypass does not extend to any release or future review.

## Maintaining this ledger

For each acceptance, record the trait name, source and trait revision, exact reviewed scope, evidence, and explicit maintainer approval reference. Keep the original approval separate from later agent reassessment. Record a stale or superseded scope rather than silently broadening it. Preserve raw model findings: acceptance resolves the review decision, not the machine verdict.

The two callback-wording experiments were abandoned without changing the retained trait. Both preserved correct classification of the four small controls, but neither cleared the two original real-file findings. No acceptance or template amendment resulted from those experiments.
