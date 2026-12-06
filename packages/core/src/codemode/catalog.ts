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

// `tool:<path>` for a listed tool, `ns:<path>` for a namespace, `other` for the line about unlisted top-level tools.
const Block = Schema.Struct({ id: Schema.String, text: Schema.String })
export type Block = typeof Block.Type

const Current = Schema.Struct({ header: Schema.String, blocks: Schema.Array(Block) })
/** Exactly the text the model was shown, so updates are a diff of two stored values. No blocks means no tools. */
export type Catalog = typeof Current.Type

// prettier-ignore
export const header = `# Code Mode

The tools listed below, and \`search\`, cannot be called directly: they only work as JavaScript inside the \`execute\` tool. Every other tool you have is a normal tool call: call it directly, never inside \`execute\`.

Code Mode tools live on the global \`tools\` object. Pinned tools are listed with their signatures; namespaces are listed without their other tools. Before calling an unlisted tool, or saying you can't do something, find it with \`search(...)\`. Call a result exactly as its \`path\` says, for example \`await tools.ns.tool_name({ ... })\`. Do not guess names or arguments.

- ${searchSignature}

## Code Mode tools (call only inside \`execute\`)`

export function build(inventory: Inventory): Catalog {
  const entries = inventory.tools.toSorted(byName)
  const tools = entries.filter((entry): entry is Tool => entry.type === "tool")
  return {
    header,
    blocks: [
      ...tools.flatMap((tool) => (tool.pinned ? [toolBlock(tool.name, tool, "")] : [])),
      ...entries.flatMap((entry) => (entry.type === "namespace" ? namespaceBlocks(entry, []) : [])),
      ...other(tools.filter((tool) => !tool.pinned).map((tool) => tool.name)),
    ],
  }
}

function namespaceBlocks(namespace: Namespace, parent: ReadonlyArray<string>): ReadonlyArray<Block> {
  if (!hasTools(namespace)) return []
  const path = [...parent, namespace.name]
  const name = path.join(".")
  // Nested namespaces fold into their top-level one unless they describe themselves.
  const own =
    parent.length === 0 || (namespace.description?.trim() ?? "") !== ""
      ? [{ id: `ns:${name}`, text: describe(`${parent.length === 0 ? "" : "  "}- ${name}`, namespace.description) }]
      : []
  return [
    ...own,
    ...namespace.tools
      .toSorted(byName)
      .flatMap((entry) =>
        entry.type === "namespace"
          ? namespaceBlocks(entry, path)
          : entry.pinned
            ? [toolBlock(`${name}.${entry.name}`, entry, "  ")]
            : [],
      ),
  ]
}

function hasTools(namespace: Namespace): boolean {
  return namespace.tools.some((entry) => entry.type === "tool" || hasTools(entry))
}

function toolBlock(path: string, tool: Tool, indent: string): Block {
  return { id: `tool:${path}`, text: describe(`${indent}- ${tool.signature}`, tool.description) }
}

function describe(head: string, description: string | undefined) {
  const [first = "", ...rest] = (description ?? "").trim().split("\n")
  const indent = " ".repeat(head.indexOf("-") + 2)
  return [
    first.length === 0 ? head : `${head} // ${first.trimEnd()}`,
    ...rest.map((line) => `${indent}// ${line}`.trimEnd()),
  ].join("\n")
}

// Released built-ins worth naming while unpinned, because a capability nobody can see gets missed. Plugin tools are
// never named, so the line stays the same size however many there are.
const builtins = new Set(["cd", "classify", "generate_image", "generate_video"])

function other(unpinned: ReadonlyArray<string>): ReadonlyArray<Block> {
  if (unpinned.length === 0) return []
  const named = unpinned.filter((name) => builtins.has(name)).map((name) => `\`${name}\``)
  return [
    {
      id: "other",
      text: `- Other top-level tools aren't listed here${named.length === 0 ? "" : `, including ${named.join(", ")}`}: find them with \`search(...)\`.`,
    },
  ]
}

function byName(left: { readonly name: string }, right: { readonly name: string }) {
  if (left.name < right.name) return -1
  if (left.name > right.name) return 1
  return 0
}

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
  if (legacy.total === 0) return { header, blocks: [] }
  const single = (namespace: typeof LegacyNamespace.Type) =>
    namespace.tools.length === 1 && namespace.tools[0] === namespace.name
  const blocks = legacy.namespaces.flatMap((namespace) =>
    namespace.entries.map((entry) => ({
      id: `tool:${entry.path}`,
      // Signature lines keep their indentation; only the listing and its description continue one level up.
      text: single(namespace) ? entry.line.replace(/^ {2}(-| {2}\/\/)/gm, "$1") : entry.line,
    })),
  )
  return {
    header,
    blocks: [
      ...blocks.filter((block) => !block.id.includes(".")),
      ...legacy.namespaces
        .filter((namespace) => !single(namespace))
        .flatMap((namespace) => [
          { id: `ns:${namespace.name}`, text: describe(`- ${namespace.name}`, namespace.description) },
          ...blocks.filter((block) => block.id.startsWith(`tool:${namespace.name}.`)),
        ]),
      ...other(
        legacy.namespaces
          .filter((namespace) => single(namespace) && namespace.entries.length === 0)
          .map((namespace) => namespace.name),
      ),
    ],
  }
}

export const Catalog = Schema.Union([
  Current,
  Legacy.pipe(
    Schema.decodeTo(Schema.toType(Current), {
      decode: SchemaGetter.transform(fromLegacy),
      encode: SchemaGetter.forbidden(() => "Legacy Code Mode catalogs are read-only"),
    }),
  ),
])
