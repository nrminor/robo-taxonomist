---
name: bind-construction-and-yields-before-calls
subject: Constructor and yield expressions used in call arguments
requirement: Bind constructed values and yielded results to descriptive names
  before passing them to calls. Do not evaluate new or yield expressions inside
  call arguments, including nested argument expressions.
applicability: Argument evaluation, not the bodies of callbacks or generators
  passed to functions such as Effect.gen or Effect.fn.
purpose: Make construction, effect execution, and consumption read in execution order.
---
```ts
// Before
return Result.fail(new InvalidInput({ input }));
consume(yield* loadInput());

// After
const error = new InvalidInput({ input });

return Result.fail(error);

const input = yield* loadInput();

consume(input);
```

The examples are independent. Creating a lazy callback that later constructs an error is different from constructing the error while evaluating the enclosing call's arguments.