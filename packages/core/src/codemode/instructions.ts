export * as CodeModeInstructions from "./instructions.js"

import { toolExpression } from "@opencode/codemode"
import { Effect, Schema } from "effect"
import { Instructions } from "../instructions/index.js"
import { CodeModeCatalog } from "./catalog.js"

const empty =
  "No Code Mode tools are currently available. Later Code Mode catalog updates may add or remove tools. Do not call `execute` unless there is at least one available Code Mode tool."

export function render(catalog: CodeModeCatalog.Catalog) {
  if (catalog.blocks.length === 0) return empty
  return `${catalog.header}\n\n${catalog.blocks.map((block) => block.text).join("\n")}`
}

// Changed and new blocks are sent as they are and removed ones by name, so the model ends up with exactly the blocks
// a fresh catalog shows. A changed header or an empty side restates the whole catalog instead.
export function update(previous: CodeModeCatalog.Catalog, current: CodeModeCatalog.Catalog) {
  const replacement = `The Code Mode tool catalog has changed. This catalog supersedes the previous Code Mode tool catalog.\n\n${render(current)}`
  if (previous.blocks.length === 0 && current.blocks.length === 0) return undefined
  if (previous.blocks.length === 0 || current.blocks.length === 0 || previous.header !== current.header)
    return replacement
  const before = new Map(previous.blocks.map((block) => [block.id, block.text]))
  const after = new Set(current.blocks.map((block) => block.id))
  const upserted = current.blocks.filter((block) => before.get(block.id) !== block.text)
  const removed = previous.blocks.map((block) => block.id).filter((id) => !after.has(id))
  // A gone namespace takes the blocks under it along.
  const namespaces = removed.filter((id) => id.startsWith("ns:") && !id.includes("."))
  const folded = removed.filter(
    (id) =>
      !namespaces.some(
        (namespace) => id === namespace || id.startsWith(`tool:${namespace.slice(3)}.`) || id.startsWith(`${namespace}.`),
      ),
  )
  const unlisted = folded.filter((id) => id !== "other").map((id) => toolExpression(id.slice(id.indexOf(":") + 1)))
  const parts = [
    "The Code Mode tool catalog has changed.",
    ...(upserted.length === 0
      ? []
      : [
          [
            "New or changed listings (each replaces an earlier listing of the same name):",
            ...upserted.map((block) => block.text),
          ].join("\n"),
        ]),
    ...(unlisted.length === 0
      ? []
      : [
          `No longer listed: ${unlisted.join(", ")}. Before calling one, find it with \`search(...)\`; it may be gone.`,
        ]),
    ...(namespaces.length === 0
      ? []
      : [`Namespaces no longer available; do not use: ${namespaces.map((id) => `\`${id.slice(3)}\``).join(", ")}.`]),
    ...(folded.includes("other") ? ["Every top-level Code Mode tool is now listed."] : []),
  ]
  if (parts.length === 1) return undefined
  const text = parts.join("\n\n")
  return text.length < replacement.length ? text : replacement
}

const key = Instructions.Key.make("core/codemode")
const codec = Schema.toCodecJson(CodeModeCatalog.Catalog)

export const make = (inventory?: CodeModeCatalog.Inventory): Instructions.List =>
  Instructions.make({
    key,
    codec,
    read: Effect.succeed(inventory === undefined ? Instructions.removed : CodeModeCatalog.build(inventory)),
    render: {
      initial: render,
      changed: update,
      removed: () =>
        "The `execute` tool is no longer available. Permitted tools are now available as direct tool calls.",
    },
  })
