import { expect, it } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Option, Schema } from "effect";
import { AiError } from "effect/ai";
import { TaxonMatchJudgment } from "robo-taxonomist";
import { panels, records } from "../src/lib/catalog.ts";
import {
  ClassificationFailure,
  ClassifyRequest,
  PanelResponse,
  PublicModelReason,
} from "../src/lib/contract.ts";
import { publicModelFailure, publicCauseFailure } from "../src/lib/failures.ts";
import * as TestJson from "./Json.ts";

it("preserves optional confidence at the panel response JSON boundary", () => {
  const [panel] = panels;

  if (panel === undefined) throw new Error("Expected a catalog panel");

  const response = (confidence: { readonly confidence?: number | null | undefined }) => ({
    panelId: panel.id,
    rows: records.map((record) => ({
      recordId: record.id,
      matches: panel.targets.map((target) => ({
        targetId: target.id,
        judgment: TaxonMatchJudgment.cases.Undetermined.make({}),
        answer: {
          label: "undetermined",
          probabilities: { sameTaxon: 0, withinTaxon: 0, noMatch: 0, undetermined: 1 },
          ...confidence,
        },
      })),
    })),
  });

  const codec = Schema.toCodecJson(PanelResponse);
  const decode = Schema.decodeUnknownSync(codec);
  const encode = Schema.encodeSync(codec);

  for (const [wire, value] of [
    [response({}), response({})],
    [response({ confidence: 0.75 }), response({ confidence: 0.75 })],
    [response({ confidence: null }), response({ confidence: undefined })],
  ]) {
    const decoded = decode(wire);
    expect(decoded).toStrictEqual(value);
    expect(encode(decoded)).toStrictEqual(wire);
  }
});

it.effect("accepts legacy classification requests and explicit boolean refresh requests", () =>
  Effect.gen(function* () {
    for (const request of [
      { panelId: "broad" },
      { panelId: "focused", refresh: false },
      { panelId: "nested", refresh: true },
    ]) {
      const decoded = yield* Schema.decodeEffect(Schema.toCodecJson(ClassifyRequest))(request);
      expect(decoded).toEqual(request);
      const encoded = yield* Schema.encodeEffect(Schema.toCodecJson(ClassifyRequest))(decoded);
      expect(encoded).toEqual(request);
    }
  }),
);

it("round trips safe failures as direct JSON bodies", () => {
  const failure = ClassificationFailure.cases.InvalidPanel.make({});
  const encoded = Schema.encodeSync(Schema.toCodecJson(ClassificationFailure))(failure);
  expect(encoded).toEqual(TestJson.decodeSync('{"_tag":"InvalidPanel"}'));
  expect(TestJson.decodeSync(TestJson.encodeSync(encoded))).toEqual(encoded);
  expect(Schema.decodeSync(Schema.toCodecJson(ClassificationFailure))(encoded)).toEqual(failure);
});

it("retains all 19 upstream failure categories while allowlisting their fields", () => {
  const secret = "SECRET provider content";

  const response = {
    status: 500,
    headers: { authorization: secret },
  };

  const reasons: readonly AiError.AiErrorReason[] = [
    new AiError.RateLimitError({
      retryAfter: Duration.millis(1200),
      metadata: { secret },
      http: { response, body: secret },
    }),
    new AiError.QuotaExhaustedError({
      resetAt: DateTime.makeUnsafe("2026-10-29T00:00:00Z"),
      metadata: { secret },
    }),
    new AiError.AuthenticationError({
      kind: "InvalidKey",
      description: secret,
      metadata: { secret },
      http: { response },
    }),
    new AiError.ContentPolicyError({ description: secret }),
    new AiError.InvalidRequestError({
      description: secret,
      parameter: secret,
      constraint: secret,
    }),
    new AiError.InternalProviderError({ description: secret }),
    new AiError.InvalidResponseError({
      description: secret,
      metadata: { secret },
      http: { response, body: secret },
    }),
    new AiError.NetworkError({
      reason: "TransportError",
      method: "POST",
      url: secret,
      description: secret,
    }),
    new AiError.InvalidOutputError({ description: secret }),
    new AiError.StructuredOutputError({ description: secret, responseText: secret }),
    new AiError.UnsupportedSchemaError({ description: secret }),
    new AiError.UnknownError({ description: secret }),
    new AiError.ToolNotFoundError({ toolName: secret, availableTools: [secret] }),
    new AiError.ToolParameterValidationError({ toolName: secret, description: secret }),
    new AiError.InvalidToolResultError({ toolName: secret, description: secret }),
    new AiError.ToolResultEncodingError({
      toolName: secret,
      toolResult: { secret },
      description: secret,
    }),
    new AiError.ToolConfigurationError({ toolName: secret, description: secret }),
    new AiError.ToolkitRequiredError({
      pendingApprovals: [secret],
      description: secret,
    }),
    new AiError.InvalidUserInputError({ description: secret }),
  ];

  const reasonTags = new Set(reasons.map((reason) => reason._tag));
  expect(reasonTags.size).toBe(19);

  for (const reason of reasons) {
    const error = new AiError.AiError({ module: secret, method: secret, reason });
    const failure = publicModelFailure(error);

    expect(failure).toSatisfy(ClassificationFailure.guards.ModelFailure);

    if (!ClassificationFailure.guards.ModelFailure(failure))
      throw new Error("Expected model failure");

    expect(failure.reason._tag).toBe(reason._tag);
    expect(failure.retryable).toBe(reason.isRetryable);

    if (PublicModelReason.guards.AuthenticationError(failure.reason))
      expect(failure.reason.kind).toBe("InvalidKey");

    if (PublicModelReason.guards.QuotaExhaustedError(failure.reason)) {
      expect(failure.reason.resetAt).toEqual(DateTime.makeUnsafe("2026-10-29T00:00:00Z"));
    }

    const encoded = Schema.encodeSync(Schema.toCodecJson(ClassificationFailure))(failure);

    if (PublicModelReason.guards.QuotaExhaustedError(failure.reason)) {
      expect(encoded).toHaveProperty("reason.resetAt", "2026-10-29T00:00:00.000Z");
    }

    expect(TestJson.encodeSync(failure)).not.toContain("SECRET");
    expect(TestJson.encodeSync(encoded)).not.toContain("SECRET");
    expect(
      Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(
        TestJson.decodeSync(TestJson.encodeSync(encoded)),
      ),
    ).toEqual(failure);
  }
});

it("redacts invalid provider responses while preserving their category and non-retryability", () => {
  const secret = "SECRET provider response";

  const reason = new AiError.InvalidResponseError({
    description: secret,
    metadata: { secret },
    http: { response: { status: 200, headers: { secret } }, body: secret },
  });

  const failure = publicModelFailure(
    AiError.make({
      module: secret,
      method: secret,
      reason,
    }),
  );

  const encoded = Schema.encodeSync(Schema.toCodecJson(ClassificationFailure))(failure);
  expect(encoded).toEqual(
    TestJson.decodeSync(
      '{"_tag":"ModelFailure","reason":{"_tag":"InvalidResponseError"},"retryable":false}',
    ),
  );
  expect(TestJson.encodeSync(failure)).not.toContain("SECRET");
  expect(TestJson.encodeSync(encoded)).not.toContain("SECRET");
  expect(Schema.decodeSync(Schema.toCodecJson(ClassificationFailure))(encoded)).toEqual(failure);
});

it("rejects invalid retry delays and malformed failure bodies at the boundary", () => {
  expect(() =>
    Schema.decodeSync(Schema.toCodecJson(ClassificationFailure))({ unexpected: true }),
  ).toThrow();

  const rateLimitInput = Schema.TaggedStruct("RateLimitError", {
    retryAfterMs: Schema.Unknown,
  });

  const decodeReason = Schema.decodeUnknownSync(PublicModelReason);

  expect(() => decodeReason(rateLimitInput.make({ retryAfterMs: 1 }))).not.toThrow();

  for (const retryAfterMs of [-1, Infinity]) {
    expect(() => decodeReason(rateLimitInput.make({ retryAfterMs }))).toThrow();
  }
});

it("projects retry guidance without leaking provider descriptions or causes", () => {
  const reason = new AiError.RateLimitError({
    metadata: { body: "SECRET provider body" },
    retryAfter: Duration.seconds(2),
  });

  const error = new AiError.AiError({
    module: "secret module",
    method: "secret method",
    reason,
  });

  const failure = publicModelFailure(error);
  expect(failure).toEqual(
    ClassificationFailure.cases.ModelFailure.make({
      reason: PublicModelReason.cases.RateLimitError.make({ retryAfterMs: 2000 }),
      retryable: true,
    }),
  );
  expect(
    TestJson.encodeSync(Schema.encodeSync(Schema.toCodecJson(ClassificationFailure))(failure)),
  ).not.toContain("SECRET");
  expect(publicCauseFailure(Cause.interrupt(1))).toEqual(Option.none());
  expect(publicCauseFailure(Cause.die("SECRET"))).toEqual(
    Option.some(ClassificationFailure.cases.InternalFailure.make({})),
  );
});

it.each([
  ClassificationFailure.cases.InvalidPanel.make({}),
  ClassificationFailure.cases.ConfigurationFailure.make({ requestId: "demo-42" }),
  ClassificationFailure.cases.InternalFailure.make({ requestId: "demo-42" }),
  ClassificationFailure.cases.ModelFailure.make({
    reason: PublicModelReason.cases.RateLimitError.make({ retryAfterMs: 0 }),
    retryable: true,
    requestId: "demo-42",
  }),
])("keeps failure $_tag bodies out of the success protocol", (failure) => {
  const encoded = Schema.encodeSync(Schema.toCodecJson(ClassificationFailure))(failure);
  expect(Schema.decodeSync(Schema.toCodecJson(ClassificationFailure))(encoded)).toEqual(failure);
  expect(() => Schema.decodeSync(Schema.toCodecJson(PanelResponse))(encoded)).toThrow();
});

it("does not disguise a mixed defect as a retryable model failure", () => {
  const reason = new AiError.RateLimitError({});

  const error = new AiError.AiError({
    module: "SECRET module",
    method: "decide",
    reason,
  });

  const cause = Cause.combine(Cause.fail(error), Cause.die("SECRET defect"));
  expect(publicCauseFailure(cause)).toEqual(
    Option.some(ClassificationFailure.cases.InternalFailure.make({})),
  );
});

it("preserves known failures alongside interruption and hides unknown typed errors", () => {
  const failure = ClassificationFailure.cases.ConfigurationFailure.make({
    requestId: "demo-42",
  });

  const reason = new AiError.RateLimitError({});

  const modelError = new AiError.AiError({
    module: "fixture",
    method: "decide",

    reason,
  });

  expect(publicCauseFailure(Cause.combine(Cause.fail(failure), Cause.interrupt(1)))).toEqual(
    Option.some(failure),
  );
  expect(publicCauseFailure(Cause.fail(modelError))).toEqual(
    Option.some(
      ClassificationFailure.cases.ModelFailure.make({
        reason: PublicModelReason.cases.RateLimitError.make({}),
        retryable: true,
      }),
    ),
  );
  expect(publicCauseFailure(Cause.fail({ body: "SECRET unknown failure" }))).toEqual(
    Option.some(ClassificationFailure.cases.InternalFailure.make({})),
  );
});

it("omits unusable provider retry guidance but retains an immediate retry", () => {
  for (const retryAfter of [undefined, Duration.millis(-1), Duration.infinity]) {
    const reason = new AiError.RateLimitError({ retryAfter });

    const error = new AiError.AiError({
      module: "fixture",
      method: "decide",
      reason,
    });

    const failure = publicModelFailure(error);

    expect(failure).toEqual(
      ClassificationFailure.cases.ModelFailure.make({
        reason: PublicModelReason.cases.RateLimitError.make({}),
        retryable: true,
      }),
    );
  }

  const reason = new AiError.RateLimitError({ retryAfter: Duration.zero });

  const error = new AiError.AiError({
    module: "fixture",
    method: "decide",

    reason,
  });

  const failure = publicModelFailure(error);

  expect(failure).toEqual(
    ClassificationFailure.cases.ModelFailure.make({
      reason: PublicModelReason.cases.RateLimitError.make({ retryAfterMs: 0 }),
      retryable: true,
    }),
  );
});
