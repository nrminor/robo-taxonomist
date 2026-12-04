import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Errors from "../errors.ts";
import { TaxonId, TaxonName, TaxonSource } from "../schemas.ts";

const decimalId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/u));

const rootId = "1";

/**
 * Construct an NCBI identifier with a decimal ID and an optional release.
 * `make` and `makeEffect` supply the taxonomy; decoding requires it in the input.
 *
 * @category schemas
 * @since 0.7.0
 * @example
 * import { NcbiTaxonId } from "robo-taxonomist";
 *
 * export const oakId = NcbiTaxonId.make({ id: "58334" });
 */
export const NcbiTaxonId = Schema.Struct({
  taxonomy: Schema.tag("ncbi"),
  id: decimalId,
  release: TaxonId.fields.release,
}).pipe(Schema.brand("NcbiTaxonId"));

/** An NCBI identifier usable wherever the library accepts a TaxonId. */
export type NcbiTaxonId = typeof NcbiTaxonId.Type;

const dumpOptions = Schema.Struct({
  directory: TaxonId.fields.taxonomy,
  release: TaxonId.fields.release,
});

type DumpOptions = typeof dumpOptions.Type;

type Node = {
  readonly parent: string;
  readonly rank: string;
  scientificName?: TaxonName;
  parentCheck?: "visiting" | "verified";
};

type RecordedName = {
  readonly id: string;
  readonly nameClass: string;
};

const rowFraming = Schema.String.check(Schema.isPattern(/\t\|$/u));

const checkFraming = Schema.decodeUnknownResult(rowFraming);

const decodeNode = Schema.decodeUnknownResult(
  Schema.Tuple([decimalId, decimalId, TaxonId.fields.taxonomy]),
);

const decodeName = Schema.decodeUnknownResult(
  Schema.Tuple([decimalId, TaxonName, Schema.String, TaxonId.fields.taxonomy]),
);

const decodeMerge = Schema.decodeUnknownResult(Schema.Tuple([decimalId, decimalId]));

const decodeDeletion = Schema.decodeUnknownResult(Schema.Tuple([decimalId]));

const readRows = <A, E>(
  fs: FileSystem.FileSystem,
  path: string,
  decode: (fields: readonly string[]) => Result.Result<A, Schema.SchemaError>,
  add: (row: A, line: number) => Result.Result<void, E>,
  columnLimit?: number,
) => {
  let line = 0;

  const rows = fs.stream(path).pipe(
    Stream.mapError((cause) => new Errors.TaxonSnapshotReadError({ path, cause })),
    Stream.decodeText,
    Stream.splitLines,
  );

  return Stream.runForEachArray(
    rows,
    Effect.fnUntraced(function* (batch) {
      for (const text of batch) {
        line++;
        const framing = checkFraming(text);

        if (Result.isFailure(framing)) {
          return yield* new Errors.InvalidTaxonSnapshot({ path, line, cause: framing.failure });
        }

        const fields = text.slice(0, -2).split("\t|\t", columnLimit);
        const row = decode(fields);

        if (Result.isFailure(row)) {
          return yield* new Errors.InvalidTaxonSnapshot({ path, line, cause: row.failure });
        }

        const outcome = add(row.success, line);

        if (Result.isFailure(outcome)) return yield* Effect.fail(outcome.failure);
      }
    }),
  );
};

const checkParents = (
  nodes: MutableHashMap.MutableHashMap<string, Node>,
): Result.Result<void, typeof Errors.NcbiDumpIssue.Type> => {
  const maybeRoot = MutableHashMap.get(nodes, rootId);
  const issues = Errors.NcbiDumpIssue.cases;

  if (Option.isNone(maybeRoot)) {
    const issue = issues.InvalidRoot.make({});

    return Result.fail(issue);
  }

  if (maybeRoot.value.parent !== rootId) {
    const issue = issues.InvalidRoot.make({ parentId: maybeRoot.value.parent });

    return Result.fail(issue);
  }

  maybeRoot.value.parentCheck = "verified";

  for (const [id, node] of nodes) {
    let currentId = id;
    let current = node;

    // A verified path already terminates at the root. Only the active path is visiting.
    while (current.parentCheck !== "verified") {
      if (current.parentCheck === "visiting") {
        const issue = issues.ParentCycle.make({ id: currentId });

        return Result.fail(issue);
      }

      const parentId = current.parent;
      const maybeParent = MutableHashMap.get(nodes, parentId);

      if (Option.isNone(maybeParent)) {
        const issue = issues.MissingTaxonParent.make({ id: currentId, parentId });

        return Result.fail(issue);
      }

      current.parentCheck = "visiting";
      currentId = parentId;
      current = maybeParent.value;
    }

    let maybeAncestor = Option.some(node);

    while (Option.isSome(maybeAncestor) && maybeAncestor.value.parentCheck === "visiting") {
      maybeAncestor.value.parentCheck = "verified";
      maybeAncestor = MutableHashMap.get(nodes, maybeAncestor.value.parent);
    }
  }

  return Result.void;
};

const openDump = Effect.fnUntraced(function* (options: DumpOptions) {
  const configured = yield* Schema.decodeEffect(dumpOptions)(options).pipe(
    Effect.mapError(Errors.InvalidInput.from),
  );

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { directory, ...release } = configured;
  const source = TaxonSource.cases.Snapshot.make({ taxonomy: "ncbi", ...release });
  const nodes = MutableHashMap.empty<string, Node>();
  const merges = MutableHashMap.empty<string, string>();
  const deletions = new Set<string>();
  const names = MutableHashMap.empty<TaxonName, RecordedName[]>();

  const nodesPath = path.join(directory, "nodes.dmp");
  yield* readRows(
    fs,
    nodesPath,
    decodeNode,
    ([id, parent, rank], line) => {
      if (MutableHashMap.has(nodes, id)) {
        const reason = Errors.NcbiDumpIssue.cases.DuplicateTaxonNode.make({
          id,
          path: nodesPath,
          line,
        });

        const error = new Errors.InconsistentNcbiDump({ ...configured, reason });

        return Result.fail(error);
      }

      MutableHashMap.set(nodes, id, { parent, rank });

      return Result.void;
    },
    3,
  );

  const namesPath = path.join(directory, "names.dmp");
  yield* readRows(fs, namesPath, decodeName, ([id, name, , nameClass], line) => {
    const maybeNode = MutableHashMap.get(nodes, id);

    if (Option.isNone(maybeNode)) {
      const reason = Errors.NcbiDumpIssue.cases.NameWithoutTaxon.make({
        id,
        path: namesPath,
        line,
      });

      const error = new Errors.InconsistentNcbiDump({ ...configured, reason });

      return Result.fail(error);
    }

    if (nameClass === "scientific name") {
      if (maybeNode.value.scientificName !== undefined) {
        const reason = Errors.NcbiDumpIssue.cases.ScientificNameCount.make({
          id,
          count: 2,
          path: namesPath,
          line,
        });

        const error = new Errors.InconsistentNcbiDump({ ...configured, reason });

        return Result.fail(error);
      }

      maybeNode.value.scientificName = name;
    }

    if (
      nameClass !== "scientific name" &&
      nameClass !== "synonym" &&
      nameClass !== "genbank synonym"
    ) {
      return Result.void;
    }

    const match = { id, nameClass };
    const maybeExisting = MutableHashMap.get(names, name);

    if (Option.isNone(maybeExisting)) MutableHashMap.set(names, name, [match]);
    else maybeExisting.value.push(match);

    return Result.void;
  });

  const mergesPath = path.join(directory, "merged.dmp");
  yield* readRows(fs, mergesPath, decodeMerge, ([id, target], line) => {
    const maybeFirst = MutableHashMap.get(merges, id);

    if (Option.isSome(maybeFirst) && maybeFirst.value !== target) {
      const reason = Errors.NcbiDumpIssue.cases.ConflictingMergeTargets.make({
        id,
        first: maybeFirst.value,
        second: target,
        path: mergesPath,
        line,
      });

      const error = new Errors.InconsistentNcbiDump({ ...configured, reason });

      return Result.fail(error);
    }

    MutableHashMap.set(merges, id, target);

    return Result.void;
  });
  yield* readRows(fs, path.join(directory, "delnodes.dmp"), decodeDeletion, ([id]) => {
    deletions.add(id);

    return Result.void;
  });

  const parents = checkParents(nodes);

  if (Result.isFailure(parents)) {
    const error = new Errors.InconsistentNcbiDump({ ...configured, reason: parents.failure });

    return yield* error;
  }

  for (const [id, targetId] of merges) {
    if (MutableHashMap.has(nodes, id)) {
      const reason = Errors.NcbiDumpIssue.cases.ConflictingTaxonStatus.make({
        id,
        existing: "current",
        incoming: "merged",
      });

      return yield* new Errors.InconsistentNcbiDump({ ...configured, reason });
    }

    if (!MutableHashMap.has(nodes, targetId)) {
      const reason = Errors.NcbiDumpIssue.cases.MissingMergeTarget.make({ id, targetId });

      return yield* new Errors.InconsistentNcbiDump({ ...configured, reason });
    }
  }

  for (const id of deletions) {
    let existing: "current" | "merged" | undefined;

    if (MutableHashMap.has(nodes, id)) {
      existing = "current";
    } else if (MutableHashMap.has(merges, id)) {
      existing = "merged";
    } else {
      existing = undefined;
    }

    if (existing !== undefined) {
      const reason = Errors.NcbiDumpIssue.cases.ConflictingTaxonStatus.make({
        id,
        existing,
        incoming: "deleted",
      });

      return yield* new Errors.InconsistentNcbiDump({ ...configured, reason });
    }
  }

  for (const [id, node] of nodes) {
    if (node.scientificName === undefined) {
      const reason = Errors.NcbiDumpIssue.cases.ScientificNameCount.make({
        id,
        count: 0,
        path: namesPath,
      });

      return yield* new Errors.InconsistentNcbiDump({ ...configured, reason });
    }
  }

  return {
    source,
    node: (id: string) => Option.getOrUndefined(MutableHashMap.get(nodes, id)),
    replacement: (id: string) => Option.getOrUndefined(MutableHashMap.get(merges, id)),
    isDeleted: (id: string) => deletions.has(id),
    names: (name: TaxonName): readonly RecordedName[] =>
      Option.getOrElse(MutableHashMap.get(names, name), () => []),
  };
});

/** Supply an unpacked NCBI taxonomy snapshot to the NCBI lookup adapter. */
export class NcbiDump extends Context.Service<
  NcbiDump,
  Effect.Success<ReturnType<typeof openDump>>
>()("robo-taxonomist/NcbiDump") {
  /** Load the four required dump files from a directory. */
  static layerAt = (options: DumpOptions) => Layer.effect(NcbiDump, openDump(options));
}
