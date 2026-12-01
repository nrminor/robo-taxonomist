---
name: represent-outcomes-as-algebraic-values
subject: Operation outcomes and runtime lookups
requirement: Represent expected outcomes with algebraic values and handle them
  through matching or composition, rather than sentinel returns or thrown
  expected errors.
applicability: Outcome protocols, not ordinary void commands, boolean
  predicates, or optional record fields. Preserve existing Effect success/error
  channels. Tests may assert that a particular variant is present.
purpose: Make success, failure, and absence explicit in the type and visible to callers.
---
```ts
// Before: undefined means success; omission is indistinguishable.
const validate = (input: Input): InvalidInput | undefined => {
  if (invalid(input)) return new InvalidInput({ input });
};

// After: both outcomes are values.
const validate = (input: Input): Result.Result<void, InvalidInput> => {
  if (invalid(input)) {
    const error = new InvalidInput({ input });

    return Result.fail(error);
  }

  return Result.void;
};

const message = Result.match(validate(input), {
  onFailure: describeInvalidInput,
  onSuccess: () => "Accepted",
});
```

Here `invalid` stands for existing validation logic, not hand-written boundary parsing.

```ts
// Before: a void-returning validator throws on expected bad input.
const validate = (input: Input): void => {
  if (invalid(input)) throw new InvalidInput({ input });
};

// After: schema decoding returns a matchable outcome.
const decodeInput = Schema.decodeUnknownResult(Input);
```

```ts
// Before: a lookup escapes its absence channel.
const value = Option.getOrThrow(HashMap.get(values, key));

// After: preserve absence for the caller to handle.
const value = HashMap.get(values, key);
```

Result.void is an example of explicit success without a payload, not the governing rule. Richer outcomes belong in domain-specific tagged unions.