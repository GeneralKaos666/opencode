export * as CodeModeCatalog from "./catalog.js"

import { searchSignature } from "@opencode/codemode"
import { Schema, SchemaGetter } from "effect"

export type Tool = {
  readonly type: "tool"
  readonly name: string
  readonly description: string
  /** Read only for pinned tools, the only ones the catalog lists with a signature. */
  readonly signature: string
  readonly pinned?: boolean
  /** Registration order: OpenCode's own plugins register before others, so their tools come first. */
  readonly order?: number
}

export type Namespace = {
  readonly type: "namespace"
  readonly name: string
  readonly description?: string
  readonly tools: ReadonlyArray<Tool | Namespace>
}

export type Inventory = {
  readonly tools: ReadonlyArray<Tool | Namespace>
}

const Path = Schema.Array(Schema.String)
const Block = Schema.Union([
  Schema.TaggedStruct("tool", { path: Path, text: Schema.String }),
  Schema.TaggedStruct("namespace", { path: Path, text: Schema.String }),
  // Names the top-level tools listed without signatures.
  Schema.TaggedStruct("other", { text: Schema.String }),
])
export type Block = typeof Block.Type

const Rendered = Schema.Struct({ header: Schema.String, blocks: Schema.Array(Block) }).pipe(
  Schema.brand("CodeModeCatalog.Catalog"),
)
/**
 * Exactly the text the model was shown, so an update is a diff of two stored values. Built only by `build` or by
 * decoding a stored one. No blocks means no tools.
 */
export type Catalog = typeof Rendered.Type

/** Identifies a block across catalogs: an update replaces or retracts blocks by key. */
export const key = (block: Block) => (block._tag === "other" ? "other" : `${block._tag}:${block.path.join(".")}`)

// prettier-ignore
export const header = `# Code Mode

The tools listed below, and \`search\`, cannot be called directly: they only work as JavaScript inside the \`execute\` tool. Every other tool you have is a normal tool call: call it directly, never inside \`execute\`.

Code Mode tools live on the global \`tools\` object. Pinned tools are listed with their signatures; namespaces are listed without their other tools. Before calling an unlisted tool, or saying you can't do something, find it with \`search(...)\`. Call a result exactly as its \`path\` says, for example \`await tools.ns.tool_name({ ... })\`. Do not guess names or arguments.

- ${searchSignature}

## Code Mode tools (call only inside \`execute\`)`

export function build(inventory: Inventory): Catalog {
  const entries = inventory.tools.toSorted(byName)
  const tools = entries.filter((entry): entry is Tool => entry.type === "tool")
  return Rendered.make({
    header,
    blocks: [
      ...tools.flatMap((tool) => (tool.pinned ? [listing("tool", [tool.name], tool.signature, tool.description)] : [])),
      ...entries.flatMap((entry) => (entry.type === "namespace" ? namespaceBlocks(entry, []) : [])),
      ...other(
        tools
          .filter((tool) => !tool.pinned)
          .toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0))
          .map((tool) => tool.name),
      ),
    ],
  })
}

function namespaceBlocks(namespace: Namespace, parent: ReadonlyArray<string>): ReadonlyArray<Block> {
  if (!hasTools(namespace)) return []
  const path = [...parent, namespace.name]
  // Nested namespaces fold into their top-level one unless they describe themselves.
  const own =
    parent.length === 0 || (namespace.description?.trim() ?? "") !== ""
      ? [listing("namespace", path, path.join("."), namespace.description)]
      : []
  return [
    ...own,
    ...namespace.tools
      .toSorted(byName)
      .flatMap((entry) =>
        entry.type === "namespace"
          ? namespaceBlocks(entry, path)
          : entry.pinned
            ? [listing("tool", [...path, entry.name], entry.signature, entry.description)]
            : [],
      ),
  ]
}

function hasTools(namespace: Namespace): boolean {
  return namespace.tools.some((entry) => entry.type === "tool" || hasTools(entry))
}

// Top-level entries start the line and everything inside a namespace sits one level under it, with the description's
// further lines continuing under the first.
function listing(tag: "tool" | "namespace", path: ReadonlyArray<string>, head: string, description?: string): Block {
  const indent = path.length === 1 ? "" : "  "
  const [first = "", ...rest] = (description ?? "").trim().split("\n")
  const text = [
    first.length === 0 ? `${indent}- ${head}` : `${indent}- ${head} // ${first.trimEnd()}`,
    ...rest.map((line) => `${indent}  // ${line}`.trimEnd()),
  ].join("\n")
  return { _tag: tag, path, text }
}

// The first in registration order, so OpenCode's own stay ahead of the cap, shown sorted by name so a change in load
// order alone changes nothing. About 4-7 tokens a name: at most ~700 tokens however many top-level tools there are, and
// adding or removing a tool past the cap changes nothing.
const NAMES = 100

function other(unpinned: ReadonlyArray<string>): ReadonlyArray<Block> {
  if (unpinned.length === 0) return []
  const names = unpinned.slice(0, NAMES).toSorted().join(", ")
  const tail = unpinned.length > NAMES ? " and more: find them" : "; find their arguments"
  return [
    {
      _tag: "other",
      text: `- Other top-level tools, not listed with signatures: ${names}${tail} with \`search(...)\`.`,
    },
  ]
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name < right.name ? -1 : left.name > right.name ? 1 : 0

// Catalogs stored before blocks: namespaces were first path segments with counts, and a one-tool namespace named
// after its tool was a top-level tool.
const LegacyNamespace = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  tools: Schema.Array(Schema.String),
  entries: Schema.Array(Schema.Struct({ path: Schema.String, line: Schema.String })),
})
const Legacy = Schema.Struct({ total: Schema.Number, namespaces: Schema.Array(LegacyNamespace) })

function fromLegacy(legacy: typeof Legacy.Type): Catalog {
  if (legacy.total === 0) return Rendered.make({ header, blocks: [] })
  const single = (namespace: typeof LegacyNamespace.Type) =>
    namespace.tools.length === 1 && namespace.tools[0] === namespace.name
  return Rendered.make({
    header,
    blocks: [
      // Signature lines keep their indentation; only the listing and its description continue one level up.
      ...legacy.namespaces
        .filter(single)
        .flatMap((namespace) => namespace.entries)
        .map(
          (entry): Block => ({
            _tag: "tool",
            path: [entry.path],
            text: entry.line.replace(/^ {2}(-| {2}\/\/)/gm, "$1"),
          }),
        ),
      ...legacy.namespaces
        .filter((namespace) => !single(namespace))
        .flatMap((namespace) => [
          listing("namespace", [namespace.name], namespace.name, namespace.description),
          ...namespace.entries.map((entry): Block => ({ _tag: "tool", path: entry.path.split("."), text: entry.line })),
        ]),
      ...other(
        legacy.namespaces
          .filter((namespace) => single(namespace) && namespace.entries.length === 0)
          .map((namespace) => namespace.name),
      ),
    ],
  })
}

export const Catalog = Schema.Union([
  Rendered,
  Legacy.pipe(
    Schema.decodeTo(Schema.toType(Rendered), {
      decode: SchemaGetter.transform(fromLegacy),
      encode: SchemaGetter.forbidden(() => "Legacy Code Mode catalogs are read-only"),
    }),
  ),
])
