// @vitest-environment node
import assert from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { vi } from "vitest";
import {
  Array,
  Cause,
  Clock,
  Config,
  ConfigProvider,
  Context,
  DateTime,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Match,
  Option,
  Record,
  Redacted,
  Schema,
} from "effect";
import { AiError, Decision, DecisionModel } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";
import { TaxonMatchJudgment, TaxonName, Taxonomy } from "robo-taxonomist";
import { ClassificationFailure, PanelResponse, PublicModelReason } from "../src/lib/contract.ts";
import { ClassificationFailureWithCause } from "../src/lib/failures.ts";
import { makeHandlers } from "../src/server/classify.ts";
import { ConfiguredPanelResults } from "../src/server/configured-model.ts";
import * as ClefModel from "../src/server/clef-model.ts";
import { PanelResults } from "../src/server/panel-results.ts";
import * as TestJson from "./Json.ts";

const requestPanel = (panelId = "broad") =>
  new Request("http://localhost/api/classify", {
    method: "POST",
    body: TestJson.encodeSync({ panelId }),
  });

const clefRequest = Schema.Struct({
  model: Schema.Literal("clef"),
  state: Schema.Struct({
    records: Schema.Array(Schema.String),
    taxa: Schema.Array(Schema.Struct({ scientificName: Schema.String })),
  }),
  questions: Schema.Record(
    Schema.String,
    Schema.Struct({
      type: Schema.Literal("choice"),
      instructions: Schema.String,
      criteria: Schema.Record(Schema.String, Schema.String),
    }),
  ),
});

const noMatchAnswer = {
  type: "choice",
  choice: "noMatch",
  probabilities: {
    sameTaxon: 0.01,
    withinTaxon: 0.01,
    noMatch: 0.95,
    undetermined: 0.03,
  },
  confidence: 0.8,
};

const accountId = "0123456789abcdef0123456789abcdef";

const token = "offline-clef-token-never-use-for-authentication";

const liveConfig = {
  DEMO_MODEL: "clef",
  CLOUDFLARE_ACCOUNT_ID: accountId,
  CLOUDFLARE_API_TOKEN: token,
};

class RequestId extends Context.Service<RequestId, string>()("test/ClefRequestId") {}

it.effect("rejects a substituted answer even when the answer count matches", () => {
  const decision = Decision.classify({
    instructions: "Classify this",
    criteria: { noMatch: "No", sameTaxon: "Yes" },
  });

  const definition = Decision.make({ input: Schema.Null, decisions: { question: decision } });

  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    const body: unknown = await request.json();

    const wireRequest = Schema.decodeUnknownSync(
      Schema.Struct({ questions: Schema.Record(Schema.String, Schema.Unknown) }),
    )(body);

    expect(wireRequest.questions).toEqual({
      question: {
        type: "choice",
        instructions: "Classify this",
        criteria: { noMatch: "No", sameTaxon: "Yes" },
      },
    });

    return Response.json({
      success: true,
      result: {
        model: "clef",
        answers: { unexpected: noMatchAnswer },
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    });
  });

  return Effect.gen(function* () {
    const exit = yield* DecisionModel.decide(definition, { input: null }).pipe(Effect.exit);
    assert(Exit.isFailure(exit));
    const error = Option.getOrThrow(Cause.findErrorOption(exit.cause));
    assert(AiError.isAiError(error));
    expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
    expect(fetch).toHaveBeenCalledTimes(1);
  }).pipe(
    Effect.provide(
      ClefModel.clefModelLayer({ accountId, apiToken: Redacted.make(token) }).pipe(
        Layer.provide(
          FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
        ),
      ),
    ),
  );
});

it.effect.each([
  {
    name: "a rating decision",
    decision: Decision.rate({ instructions: "Rate this", criteria: ["low", "high"] }),
    description: "This Clef adapter supports only Classify decisions",
    schemaFailure: false,
  },
  {
    name: "a probability decision",
    decision: Decision.probability({ instructions: "Estimate this" }),
    description: "This Clef adapter supports only Classify decisions",
    schemaFailure: false,
  },
  {
    name: "structured classification instructions",
    decision: Decision.classify({
      instructions: { task: "SECRET instructions" },
      criteria: { yes: "Yes", no: "No" },
    }),
    description: "This Clef adapter requires string instructions and criteria",
    schemaFailure: true,
  },
  {
    name: "a null classification criterion",
    decision: Decision.classify({
      instructions: "Classify this",
      criteria: { yes: "Yes", no: null },
    }),
    description: "This Clef adapter requires string instructions and criteria",
    schemaFailure: true,
  },
])("rejects $name before transport", ({ decision, description, schemaFailure }) => {
  const execute = vi.fn(() => Effect.die("Unexpected provider transport"));

  const definition = Decision.make({
    input: Schema.Null,
    decisions: { question: decision },
  });

  return Effect.gen(function* () {
    const exit = yield* DecisionModel.decide(definition, { input: null }).pipe(Effect.exit);
    assert(Exit.isFailure(exit));
    const error = Option.getOrThrow(Cause.findErrorOption(exit.cause));
    assert(AiError.isAiError(error));
    expect(error).toMatchObject({ module: "ClefModel", method: "decide" });
    expect(error.reason).toBeInstanceOf(AiError.InvalidRequestError);
    expect(error.reason).toMatchObject({ description });
    expect(execute).not.toHaveBeenCalled();

    const original = Context.getOrUndefined(
      Cause.annotations(exit.cause),
      ClefModel.ClefRequestCause,
    );

    if (!schemaFailure) {
      expect(original).toBeUndefined();

      return;
    }

    assert(original !== undefined);
    const inputError = Option.getOrThrow(Cause.findErrorOption(original));
    expect(Schema.isSchemaError(inputError)).toBe(true);

    const runtime = yield* Effect.acquireRelease(
      Effect.sync(() =>
        ManagedRuntime.make(
          Layer.succeed(PanelResults, { classify: () => Effect.failCause(exit.cause) }),
        ),
      ),
      (runtime) => runtime.disposeEffect,
    );

    const response = yield* Effect.promise(() =>
      makeHandlers(runtime).classifyHttp(requestPanel()),
    );

    expect(response.status).toBe(503);
    const wire = yield* Effect.promise(() => response.text());
    expect(wire).not.toContain("SECRET");
    const actual = yield* TestJson.decode(wire);

    const expected = yield* TestJson.decode(
      '{"_tag":"ModelFailure","reason":{"_tag":"InvalidRequestError"},"retryable":false}',
    );

    expect(actual).toEqual(expected);
  }).pipe(
    Effect.provide(
      ClefModel.clefModelLayer({ accountId, apiToken: Redacted.make(token) }).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make(execute))),
      ),
    ),
  );
});

it.effect.each([false, true])(
  "retains HTTP cause annotations and accompanying interruption (%s)",
  (interrupted) =>
    Effect.gen(function* () {
      const client = HttpClient.make((request) => {
        const reason = new HttpClientError.TransportError({ request, cause: "offline" });

        const error = new HttpClientError.HttpClientError({
          reason,
        });

        const reasons: Cause.Reason<HttpClientError.HttpClientError>[] = [
          Cause.makeFailReason(error),
        ];

        if (interrupted) reasons.push(Cause.makeInterruptReason(73));

        return Effect.failCause(
          Cause.annotate(Cause.fromReasons(reasons), Context.make(RequestId, "request-17")),
        );
      });

      const result = yield* Taxonomy.sameTaxon(
        TaxonName.make("Quercus"),
        TaxonName.make("Fagus"),
      ).pipe(
        Effect.provide(
          ClefModel.clefModelLayer({ accountId, apiToken: Redacted.make(token) }).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
          ),
        ),
        Effect.exit,
      );

      expect(Exit.isFailure(result)).toBe(true);

      if (Exit.isFailure(result)) {
        expect(result.cause.reasons.map((reason) => reason._tag)).toEqual(
          interrupted ? ["Fail", "Interrupt"] : ["Fail"],
        );
        const error = Option.getOrThrow(Cause.findErrorOption(result.cause));
        assert(AiError.isAiError(error));
        expect(error.reason).toBeInstanceOf(AiError.NetworkError);

        for (const reason of result.cause.reasons) {
          expect(Context.getOrUndefined(Cause.reasonAnnotations(reason), RequestId)).toBe(
            "request-17",
          );
        }

        if (interrupted) {
          const expectedInterruptors = new Set([73]);
          expect(Cause.interruptors(result.cause)).toEqual(expectedInterruptors);
        }
      }
    }),
);

const configuredRuntime = (
  fetch: typeof globalThis.fetch,
  config: Readonly<Record<string, string>> = liveConfig,
  clock: Clock.Clock = Effect.runSync(Clock.Clock),
) =>
  ManagedRuntime.make(
    ConfiguredPanelResults.pipe(
      Layer.provide(
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
      ),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
      Layer.provideMerge(Layer.succeed(Clock.Clock, clock)),
    ),
  );

const invalidConfigurations: ReadonlyArray<{
  name: string;
  config: Readonly<Record<string, string>>;
}> = [
  { name: "missing credentials", config: { DEMO_MODEL: "clef" } },
  {
    name: "invalid account ID",
    config: { ...liveConfig, CLOUDFLARE_ACCOUNT_ID: "SECRET invalid/account" },
  },
  { name: "empty token", config: { ...liveConfig, CLOUDFLARE_API_TOKEN: "" } },
  { name: "whitespace token", config: { ...liveConfig, CLOUDFLARE_API_TOKEN: "   " } },
  {
    name: "invalid mode",
    config: { ...liveConfig, DEMO_MODEL: "SECRET invalid mode" },
  },
];

it.each(invalidConfigurations)(
  "returns a safe configuration failure before transport: $name",
  async ({ config }) => {
    const fetch = vi.fn(() => {
      const error = new Error("Provider access forbidden");

      return Promise.reject(error);
    });

    const runtime = configuredRuntime(fetch, config);

    try {
      const handlers = makeHandlers(runtime);
      const response = await handlers.classifyHttp(requestPanel());
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      const expected = TestJson.decodeSync('{"_tag":"ConfigurationFailure"}');
      const wire = await response.text();
      expect(wire).not.toContain(token);
      expect(wire).not.toContain("SECRET");
      expect(TestJson.decodeSync(wire)).toEqual(expected);
      const repeated = await handlers.classifyHttp(requestPanel());
      expect(repeated.status).toBe(503);
      expect(TestJson.decodeSync(await repeated.text())).toEqual(expected);
      expect(fetch).not.toHaveBeenCalled();

      const startup = await runtime.runPromiseExit(Effect.void);
      assert(Exit.isFailure(startup));

      const failure = Option.getOrThrow(Cause.findErrorOption(startup.cause));
      assert(failure instanceof ClassificationFailureWithCause);
      expect(failure.failure).toSatisfy(ClassificationFailure.guards.ConfigurationFailure);
      expect(Redacted.value(failure.cause)).toBeInstanceOf(Config.ConfigError);
    } finally {
      await runtime.dispose();
    }
  },
);

it("classifies through the live HTTP contract in serial bounded batches and shares cached replies", async () => {
  let active = 0;
  let maximumActive = 0;
  const questionCounts: Array<number> = [];

  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    active++;
    maximumActive = Math.max(maximumActive, active);

    try {
      const request = new Request(input, init);
      expect(request.url).toBe(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/cloudflare/clef`,
      );
      expect(request.method).toBe("POST");
      expect(request.headers.get("Authorization")).toBe(`Bearer ${token}`);
      const body = Schema.decodeUnknownSync(clefRequest)(await request.json());
      expect(body.state.records).toHaveLength(6);
      expect(TestJson.encodeSync(body.state)).not.toContain(token);
      const questions = body.questions;
      questionCounts.push(Record.size(questions));

      for (const question of Record.values(questions)) {
        const criterionNames = Record.keys(question.criteria);
        expect(criterionNames).toEqual(["sameTaxon", "withinTaxon", "noMatch", "undetermined"]);
      }

      const questionIds = Record.keys(questions);
      const reversedIds = Array.reverse(questionIds);
      const answers = Record.fromIterableWith(reversedIds, (id) => [id, noMatchAnswer]);

      return Response.json({
        success: true,
        errors: [],
        messages: [],
        result: {
          model: "clef",
          answers,
          usage: { input_tokens: 123, output_tokens: 0 },
        },
      });
    } finally {
      active--;
    }
  });

  const runtime = configuredRuntime(fetch);

  try {
    const handlers = makeHandlers(runtime);
    const response = await handlers.classifyHttp(requestPanel());
    expect(response.status).toBe(200);

    const document: unknown = await response.json();
    expect(document).toHaveProperty("panelId", "broad");
    expect(document).not.toHaveProperty("_tag");
    const reply = Schema.decodeUnknownSync(Schema.toCodecJson(PanelResponse))(document);

    expect(reply.rows).toHaveLength(24);

    const row = Array.findFirst(reply.rows, (row) => row.recordId === "r01").pipe(
      Option.getOrThrow,
    );

    const match = Array.findFirst(row.matches, (match) => match.targetId === "fungi").pipe(
      Option.getOrThrow,
    );

    expect(match).toMatchObject({
      targetId: "fungi",
      judgment: TaxonMatchJudgment.cases.NotMatched.make({ support: 0.95 }),
      answer: { label: "noMatch", confidence: 0.8 },
    });
    expect(questionCounts).toEqual([36, 36, 36, 36]);

    const cached = await handlers.classifyHttp(requestPanel());
    expect(cached.status).toBe(200);
    expect(cached.headers.get("Cache-Control")).toBe("no-store");

    const cachedReply = Schema.decodeUnknownSync(Schema.toCodecJson(PanelResponse))(
      await cached.json(),
    );

    expect(cachedReply).toEqual(reply);
    expect(fetch).toHaveBeenCalledTimes(4);

    const focused = await handlers.classifyHttp(requestPanel("focused"));
    expect(focused.status).toBe(200);
    expect(questionCounts).toEqual([36, 36, 36, 36, 60, 60, 60, 60]);

    const cachedBroad = await handlers.classifyHttp(requestPanel());
    expect(cachedBroad.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(maximumActive).toBe(1);
  } finally {
    await runtime.dispose();
  }
});

it.each(["default", "explicit"] as const)(
  "keeps %s fixture mode independent of live credentials and transport",
  async (mode) => {
    const fetch = vi.fn(() => {
      const error = new Error("Provider forbidden");

      return Promise.reject(error);
    });

    const config = {
      CLOUDFLARE_ACCOUNT_ID: "invalid",
      CLOUDFLARE_API_TOKEN: "",
    };

    const runtime = configuredRuntime(
      fetch,
      mode === "explicit" ? { ...config, DEMO_MODEL: "fixture" } : config,
    );

    try {
      const response = await makeHandlers(runtime).classifyHttp(requestPanel());
      expect(response.status).toBe(200);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
    }
  },
);

it.each([
  {
    status: 400,
    reason: PublicModelReason.cases.InvalidRequestError.make({}),
    retryable: false,
  },
  {
    status: 401,
    reason: PublicModelReason.cases.AuthenticationError.make({ kind: "InvalidKey" }),
    retryable: false,
  },
  {
    status: 403,
    reason: PublicModelReason.cases.AuthenticationError.make({
      kind: "InsufficientPermissions",
    }),
    retryable: false,
  },
  {
    status: 429,
    reason: PublicModelReason.cases.RateLimitError.make({}),
    retryable: true,
  },
  {
    status: 500,
    reason: PublicModelReason.cases.InternalProviderError.make({}),
    retryable: true,
  },
])(
  "sanitizes Clef HTTP $status without automatically retrying",
  async ({ status, reason, retryable }) => {
    const fetch = vi.fn(async () =>
      Response.json(
        { success: false, errors: [{ message: `SECRET provider body ${token}` }] },
        { status },
      ),
    );

    const runtime = configuredRuntime(fetch);

    try {
      const response = await makeHandlers(runtime).classifyHttp(requestPanel());
      expect(response.status).toBe(503);
      const wire = await response.text();
      expect(wire).not.toContain("SECRET");
      expect(wire).not.toContain(token);

      const document = TestJson.decodeSync(wire);
      expect(document).toHaveProperty("_tag", "ModelFailure");
      expect(document).toHaveProperty("retryable", retryable);
      expect(document).not.toHaveProperty("reason.description");
      const failure = Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(document);

      const expected = ClassificationFailure.cases.ModelFailure.make({
        reason,
        retryable,
      });

      expect(failure).toEqual(expected);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.dispose();
    }
  },
);

it("preserves a Clef Retry-After delay in the safe response without retrying", async () => {
  const fetch = vi.fn(
    async () =>
      new Response("SECRET provider body", {
        status: 429,
        headers: { "Retry-After": "17", "X-Secret": "SECRET header" },
      }),
  );

  const runtime = configuredRuntime(fetch);

  try {
    const response = await makeHandlers(runtime).classifyHttp(requestPanel());
    expect(response.status).toBe(503);
    const wire = await response.text();
    expect(wire).not.toContain("SECRET");
    const document = TestJson.decodeSync(wire);
    expect(document).toHaveProperty("_tag", "ModelFailure");
    expect(document).toHaveProperty("reason._tag", "RateLimitError");
    expect(document).toHaveProperty("reason.retryAfterMs", 17000);
    expect(document).toHaveProperty("retryable", true);
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(document)).toEqual(
      ClassificationFailure.cases.ModelFailure.make({
        reason: PublicModelReason.cases.RateLimitError.make({ retryAfterMs: 17000 }),
        retryable: true,
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it.each([
  { header: "Sun, 06 Nov 1994 08:49:37 GMT", retryAfterMs: 17000 },
  { header: "Sunday, 06-Nov-94 08:49:37 GMT", retryAfterMs: 17000 },
  { header: "Sun Nov  6 08:49:37 1994", retryAfterMs: 17000 },
  { header: "Sun, 06 Nov 1994 08:49:19 GMT", retryAfterMs: 0 },
  { header: "not a date", retryAfterMs: undefined },
  { header: "Sun, 31 Feb 2094 08:49:37 GMT", retryAfterMs: undefined },
  { header: "1.5", retryAfterMs: undefined },
  { header: "-1", retryAfterMs: undefined },
])("interprets Retry-After $header using the Effect clock", async ({ header, retryAfterMs }) => {
  const now = DateTime.toEpochMillis(DateTime.makeUnsafe("1994-11-06T08:49:20Z"));
  const nanos = BigInt(now) * 1_000_000n;
  const liveClock = Effect.runSync(Clock.Clock);

  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.succeed(now),
    currentTimeNanosUnsafe: () => nanos,
    currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos,
    monotonicTimeNanos: Effect.succeed(nanos),
    sleep: (duration) => liveClock.sleep(duration),
  };

  const fetch = vi.fn(
    async () =>
      new Response("SECRET", {
        status: 429,
        headers: { "Retry-After": header },
      }),
  );

  const runtime = configuredRuntime(fetch, liveConfig, clock);

  try {
    const response = await makeHandlers(runtime).classifyHttp(requestPanel());
    expect(response.status).toBe(503);
    const wire = await response.text();
    expect(wire).not.toContain("SECRET");

    const document = TestJson.decodeSync(wire);
    expect(document).toHaveProperty("_tag", "ModelFailure");
    expect(document).toHaveProperty("reason._tag", "RateLimitError");
    expect(document).toHaveProperty("retryable", true);

    if (retryAfterMs === undefined) expect(document).not.toHaveProperty("reason.retryAfterMs");
    else expect(document).toHaveProperty("reason.retryAfterMs", retryAfterMs);

    const failure = Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(document);

    expect(failure).toEqual(
      ClassificationFailure.cases.ModelFailure.make({
        reason: PublicModelReason.cases.RateLimitError.make(
          retryAfterMs === undefined ? {} : { retryAfterMs },
        ),
        retryable: true,
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it("sanitizes transport failures without retrying", async () => {
  const fetch = vi.fn(() => {
    const error = new Error(`SECRET transport ${token}`);

    return Promise.reject(error);
  });

  const runtime = configuredRuntime(fetch);

  try {
    const response = await makeHandlers(runtime).classifyHttp(requestPanel());
    expect(response.status).toBe(503);
    const wire = await response.text();
    expect(wire).not.toContain(token);
    expect(wire).not.toContain("SECRET");

    const document = TestJson.decodeSync(wire);
    expect(document).toHaveProperty("_tag", "ModelFailure");
    expect(document).toHaveProperty("reason._tag", "NetworkError");
    expect(document).toHaveProperty("retryable", true);
    expect(document).not.toHaveProperty("reason.description");
    const failure = Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(document);

    const expected = ClassificationFailure.cases.ModelFailure.make({
      reason: PublicModelReason.cases.NetworkError.make({}),
      retryable: true,
    });

    expect(failure).toEqual(expected);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it("aborts the actual transport when the final HTTP waiter cancels", async () => {
  const started = Promise.withResolvers<void>();
  let aborts = 0;

  const fetch = vi.fn<typeof globalThis.fetch>(
    (input, init) =>
      new Promise((_, reject) => {
        const { signal } = new Request(input, init);
        signal.addEventListener(
          "abort",
          () => {
            aborts++;
            reject(signal.reason);
          },
          { once: true },
        );
        started.resolve();
      }),
  );

  const runtime = configuredRuntime(fetch);

  try {
    const controller = new AbortController();

    const handlers = makeHandlers(runtime);

    const pendingRequest = new Request("http://localhost/api/classify", {
      method: "POST",
      body: TestJson.encodeSync({ panelId: "broad" }),
      signal: controller.signal,
    });

    const pending = handlers.classifyHttp(pendingRequest);

    await started.promise;
    const cancellation = new Error("SECRET cancellation");
    controller.abort(cancellation);
    const response = await pending;
    expect(response.status).toBe(499);
    const body = await response.text();
    expect(body).toBe("");
    expect(aborts).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    await runtime.dispose();
  }
});

it.each(["invalid JSON", "missing answers", "unexpected answer"] as const)(
  "rejects an invalid Clef success: %s",
  async (kind) => {
    const reply = (answers: Schema.JsonObject) =>
      Response.json({
        success: true,
        result: {
          model: "clef",
          usage: { input_tokens: 1, output_tokens: 0 },
          answers,
        },
      });

    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
      Match.value(kind).pipe(
        Match.when("invalid JSON", () => new Response("SECRET not JSON", { status: 200 })),
        Match.when("missing answers", () => reply({})),
        Match.when("unexpected answer", async () => {
          const body: unknown = await new Request(input, init).json();
          const request = Schema.decodeUnknownSync(clefRequest)(body);
          const questionIds = Record.keys(request.questions);
          const returnedIds = Array.append(questionIds, "unexpected");
          const answers = Record.fromIterableWith(returnedIds, (id) => [id, noMatchAnswer]);

          return reply(answers);
        }),
        Match.exhaustive,
      ),
    );

    const runtime = configuredRuntime(fetch);

    try {
      const response = await makeHandlers(runtime).classifyHttp(requestPanel());
      expect(response.status).toBe(503);

      const document: unknown = await response.json();
      expect(document).toHaveProperty("_tag", "ModelFailure");
      expect(document).toHaveProperty("reason._tag", "InvalidOutputError");
      expect(document).toHaveProperty("retryable", true);
      expect(document).not.toHaveProperty("reason.description");
      const failure = Schema.decodeUnknownSync(Schema.toCodecJson(ClassificationFailure))(document);

      const expected = ClassificationFailure.cases.ModelFailure.make({
        reason: PublicModelReason.cases.InvalidOutputError.make({}),
        retryable: true,
      });

      expect(failure).toEqual(expected);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.dispose();
    }
  },
);
