import { describe, expect, test } from "bun:test"
import { CodeModeCatalog } from "@opencode/core/codemode/catalog"
import { CodeModeInstructions } from "@opencode/core/codemode/instructions"
import { toolExpression } from "@opencode/codemode"
import { Schema } from "effect"

const tool = (name: string, description: string, pinned = false): CodeModeCatalog.Tool => ({
  type: "tool",
  name,
  description,
  signature: `tools.${name}({\n  q: string,\n}): Promise<string>`,
  pinned,
})
const namespace = (
  name: string,
  tools: CodeModeCatalog.Namespace["tools"],
  description?: string,
): CodeModeCatalog.Namespace => ({
  type: "namespace",
  name,
  ...(description === undefined ? {} : { description }),
  tools,
})
const pinned = (path: string, description: string): CodeModeCatalog.Tool => ({
  type: "tool",
  name: path.split(".").at(-1)!,
  description,
  signature: `tools.${path}({\n  id: string,\n}): Promise<string>`,
  pinned: true,
})

const render = (tools: CodeModeCatalog.Inventory["tools"]) =>
  CodeModeInstructions.render(CodeModeCatalog.build({ tools }))
const update = (previous: CodeModeCatalog.Inventory["tools"], current: CodeModeCatalog.Inventory["tools"]) =>
  CodeModeInstructions.update(CodeModeCatalog.build({ tools: previous }), CodeModeCatalog.build({ tools: current }))
const marker = "## Code Mode tools (call only inside `execute`)\n\n"
const listing = (text: string) => text.slice(text.indexOf(marker) + marker.length)

const world = [
  pinned("read", "Read a file."),
  tool("generate_image", "Generate an image."),
  tool("approve_alert", "Approve an alert."),
  namespace(
    "opencode",
    [
      pinned("opencode.session_create", "Create a session.\nReturns its ID."),
      tool("models", "List models."),
      namespace("session", [pinned("opencode.session.move", "Move a session.")]),
      namespace("worktree", [tool("list", "List worktrees.")], "Worktree tools."),
    ],
    "Manage OpenCode.",
  ),
  namespace("github", [tool("get_issue", "Get an issue."), tool("list_prs", "List pull requests.")]),
  namespace("browser", [], "Drive the desktop browser."),
]

describe("CodeModeCatalog.build", () => {
  test("lists pinned tools with signatures and namespaces with their full descriptions, and names only unpinned built-ins", () => {
    expect(listing(render(world))).toBe(
      [
        "- tools.read({",
        "  id: string,",
        "}): Promise<string> // Read a file.",
        "- github",
        "- opencode // Manage OpenCode.",
        "  - tools.opencode.session.move({",
        "  id: string,",
        "}): Promise<string> // Move a session.",
        "  - tools.opencode.session_create({",
        "  id: string,",
        "}): Promise<string> // Create a session.",
        "    // Returns its ID.",
        "  - opencode.worktree // Worktree tools.",
        "- Other top-level tools aren't listed here, including `generate_image`: find them with `search(...)`.",
      ].join("\n"),
    )
    expect(render(world)).not.toContain("approve_alert")
    expect(render(world)).not.toContain("get_issue")
    expect(render(world)).not.toContain("browser")
  })

  test("renders the same text for one unpinned top-level tool and a thousand", () => {
    const many = Array.from({ length: 1_000 }, (_, index) => tool(`plugin_${index}`, `Plugin ${index}`))
    expect(render([...world, ...many])).toBe(render(world))
    expect(update(world, [...world, ...many])).toBeUndefined()
  })

  test("renders only the no-tools notice for an empty catalog", () => {
    expect(render([namespace("browser", [], "Drive the desktop browser.")])).toBe(
      "No Code Mode tools are currently available. Later Code Mode catalog updates may add or remove tools. Do not call `execute` unless there is at least one available Code Mode tool.",
    )
  })

  test("reads a catalog stored before blocks in the new layout", () => {
    const legacy = {
      total: 6,
      namespaces: [
        { name: "classify", tools: ["classify"], entries: [] },
        { name: "github", tools: ["github.a", "github.b"], entries: [] },
        {
          name: "opencode",
          description: "Manage OpenCode.",
          tools: ["opencode.models", "opencode.session_create"],
          entries: [{ path: "opencode.session_create", line: "  - tools.opencode.session_create({}) // Create." }],
        },
        {
          name: "read",
          tools: ["read"],
          entries: [{ path: "read", line: "  - tools.read({}) // Read.\n    // More." }],
        },
      ],
    }
    const decoded = Schema.decodeUnknownSync(Schema.toCodecJson(CodeModeCatalog.Catalog))(legacy)
    expect(listing(CodeModeInstructions.render(decoded))).toBe(
      [
        "- tools.read({}) // Read.",
        "  // More.",
        "- github",
        "- opencode // Manage OpenCode.",
        "  - tools.opencode.session_create({}) // Create.",
        "- Other top-level tools aren't listed here, including `classify`: find them with `search(...)`.",
      ].join("\n"),
    )
    expect(Schema.decodeUnknownSync(Schema.toCodecJson(CodeModeCatalog.Catalog))({ total: 0, namespaces: [] })).toEqual(
      {
        header: CodeModeCatalog.header,
        blocks: [],
      },
    )
  })
})

describe("CodeModeInstructions.update", () => {
  test("says nothing when only unpinned tools change", () => {
    const github = namespace("github", [tool("get_issue", "Get an issue."), tool("search_code", "Search code.")])
    expect(update(world, [...world.filter((entry) => entry.name !== "github"), github])).toBeUndefined()
    expect(update(world, [...world, tool("rally_sync", "Sync.")])).toBeUndefined()
    expect(update(world, [...world, tool("cd", "Change directory.")])).toBe(
      "The Code Mode tool catalog has changed.\n\n" +
        "New or changed listings (each replaces an earlier listing of the same name):\n" +
        "- Other top-level tools aren't listed here, including `cd`, `generate_image`: find them with `search(...)`.",
    )
  })

  test("sends new and changed blocks as they are", () => {
    const current = [
      ...world.filter((entry) => entry.name !== "opencode"),
      namespace(
        "opencode",
        [
          pinned("opencode.session_create", "Create a session.\nReturns its ID."),
          pinned("opencode.models", "List models."),
          namespace("session", [pinned("opencode.session.move", "Move a session.")]),
          namespace("worktree", [tool("list", "List worktrees.")], "Worktree tools."),
        ],
        "Manage OpenCode.",
      ),
      namespace("linear", [tool("issue", "Get an issue.")]),
    ]
    expect(update(world, current)).toBe(
      [
        "The Code Mode tool catalog has changed.",
        [
          "New or changed listings (each replaces an earlier listing of the same name):",
          "- linear",
          "  - tools.opencode.models({",
          "  id: string,",
          "}): Promise<string> // List models.",
        ].join("\n"),
      ].join("\n\n"),
    )
  })

  test("names removed listings and folds a gone namespace's listings into it", () => {
    const current = [
      tool("read", "Read a file."),
      tool("generate_image", "Generate an image."),
      namespace("github", [tool("get_issue", "Get an issue.")]),
      namespace("context-7", [
        { ...pinned("context-7.resolve", "Resolve."), signature: 'tools["context-7"].resolve()' },
      ]),
    ]
    const previous = [...current.slice(0, 3), namespace("context-7", [pinned("context-7.resolve", "Resolve.")])]
    expect(update(world, current)).toBe(
      [
        "The Code Mode tool catalog has changed.",
        'New or changed listings (each replaces an earlier listing of the same name):\n- context-7\n  - tools["context-7"].resolve() // Resolve.',
        "No longer listed: tools.read. Before calling one, find it with `search(...)`; it may be gone.",
        "Namespaces no longer available; do not use: `opencode`.",
      ].join("\n\n"),
    )
    expect(update(previous, [...previous.slice(0, 3), namespace("context-7", [tool("resolve", "Resolve.")])])).toBe(
      "The Code Mode tool catalog has changed.\n\n" +
        'No longer listed: tools["context-7"].resolve. Before calling one, find it with `search(...)`; it may be gone.',
    )
    expect(
      update(
        world,
        world.filter((entry) => entry.type === "namespace"),
      ),
    ).toContain("Every top-level Code Mode tool is now listed.")
  })

  test("restates the whole catalog when its header changed or either side is empty", () => {
    const catalog = CodeModeCatalog.build({ tools: world })
    const replaced = CodeModeInstructions.update({ ...catalog, header: "# Code Mode\n\nOlder wording." }, catalog)
    expect(replaced).toBe(
      `The Code Mode tool catalog has changed. This catalog supersedes the previous Code Mode tool catalog.\n\n${render(world)}`,
    )
    expect(update([], world)).toContain("This catalog supersedes the previous Code Mode tool catalog.\n\n# Code Mode")
    expect(update(world, [])).toContain("No Code Mode tools are currently available.")
  })
})

// What the model holds after reading a catalog and its updates: block text by id. Upserts are block texts verbatim and
// removals name ids, so reading is a total inverse of rendering.
type Belief = Map<string, string>

function idOf(line: string) {
  const tool = /^ {0,2}- (tools(?:\.[\w$]+|\["[^"]+"\])+)\(/.exec(line)?.[1]
  if (tool !== undefined) return `tool:${path(tool)}`
  if (line.startsWith("- Other top-level tools")) return "other"
  const name = /^ {0,2}- ([\w.-]+)(?: \/\/|$)/.exec(line)?.[1]
  if (name !== undefined) return `ns:${name}`
  throw new Error(`not a listing: ${line}`)
}

function path(expression: string) {
  return [...expression.matchAll(/\.([\w$]+)|\["([^"]+)"\]/g)].map((match) => match[1] ?? match[2]).join(".")
}

function blocks(lines: ReadonlyArray<string>) {
  const result: Array<[string, string]> = []
  for (const line of lines) {
    if (/^ {0,2}- /.test(line)) result.push([idOf(line), line])
    else if (result.length === 0) throw new Error(`no listing before: ${JSON.stringify(lines)}`)
    else result[result.length - 1]![1] += `\n${line}`
  }
  return result
}

function read(belief: Belief, text: string) {
  if (text === "") return
  if (text.includes("No Code Mode tools are currently available")) return belief.clear()
  if (text.includes(marker)) {
    belief.clear()
    for (const [id, block] of blocks(listing(text).split("\n"))) belief.set(id, block)
    return
  }
  for (const paragraph of text.split("\n\n")) {
    const [first, ...rest] = paragraph.split("\n")
    if (first === "New or changed listings (each replaces an earlier listing of the same name):")
      for (const [id, block] of blocks(rest)) belief.set(id, block)
    if (first!.startsWith("No longer listed: "))
      for (const match of first!.matchAll(/tools(?:\.[\w$]+|\["[^"]+"\])+/g)) {
        belief.delete(`tool:${path(match[0])}`)
        belief.delete(`ns:${path(match[0])}`)
      }
    if (first!.startsWith("Namespaces no longer available"))
      for (const match of first!.matchAll(/`([^`]+)`/g))
        for (const id of [...belief.keys()])
          if (id === `ns:${match[1]}` || id.startsWith(`ns:${match[1]}.`) || id.startsWith(`tool:${match[1]}.`))
            belief.delete(id)
    if (first === "Every top-level Code Mode tool is now listed.") belief.delete("other")
  }
}

const sorted = (belief: Belief) => [...belief].toSorted(([left], [right]) => (left < right ? -1 : 1))

test("updates leave the model with exactly what a fresh catalog shows, for any sequence of changes", () => {
  // A small deterministic PRNG keeps failures reproducible from the printed seed.
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  type State = { version: number; pinned: boolean; description: string }
  type Space = { description?: string; tools: Map<string, State>; nested: Map<string, Space> }
  const tools = (space: Space, parent: string): CodeModeCatalog.Inventory["tools"] => [
    ...[...space.tools].map(([name, state]) => ({
      type: "tool" as const,
      name,
      description: state.description,
      pinned: state.pinned,
      signature: `${toolExpression(`${parent}${name}`)}({\n  v${state.version}: string,\n}): Promise<string>`,
    })),
    ...[...space.nested].map(([name, nested]) => ({
      type: "namespace" as const,
      name,
      ...(nested.description === undefined ? {} : { description: nested.description }),
      tools: tools(nested, `${parent}${name}.`),
    })),
  ]
  const signatures = (space: Space, parent: string): ReadonlyArray<[string, boolean]> => [
    ...[...space.tools].map(([key, item]): [string, boolean] => [
      `${toolExpression(`${parent}${key}`)}({\n  v${item.version}:`,
      item.pinned,
    ]),
    ...[...space.nested].flatMap(([key, nested]) => signatures(nested, `${parent}${key}.`)),
  ]
  const counts = { replacements: 0, updates: 0, steps: 0 }
  for (const seed of Array.from({ length: 300 }, (_, index) => index + 1)) {
    const next = random(seed)
    const pick = <A>(items: ReadonlyArray<A>) => items[Math.floor(next() * items.length)]!
    const root: Space = {
      tools: new Map([
        ["read", { version: 0, pinned: true, description: "Read a file.\nWith pages." }],
        ["cd", { version: 0, pinned: false, description: "Change directory." }],
      ]),
      nested: new Map([
        [
          "opencode",
          {
            description: "Manage OpenCode.",
            tools: new Map([["session_create", { version: 0, pinned: true, description: "Create a session." }]]),
            nested: new Map(),
          },
        ],
      ]),
    }
    let header = CodeModeCatalog.header
    const build = () => ({ ...CodeModeCatalog.build({ tools: tools(root, "") }), header })
    let previous = build()
    const belief: Belief = new Map()
    read(belief, CodeModeInstructions.render(previous))
    for (const step of Array.from({ length: 25 }, (_, index) => index)) {
      const top = pick(["opencode", "github", "cua-driver", "machine"])
      const space = pick([root, root, root.nested.get(top), root.nested.get(top)?.nested.get("session")])
      const name = pick(["read", "cd", "classify", "generate_image", "approve_alert", "plugin_tool", "t1", "t2"])
      const state = space?.tools.get(name)
      const change = pick([
        "add",
        "add",
        "remove",
        "rename",
        "pin",
        "signature",
        "description",
        "namespace",
        "namespace",
        "namespace-description",
        "nested",
        "burst",
        "clear",
        "header",
        "detach",
      ])
      if (change === "add" && space !== undefined && state === undefined)
        space.tools.set(name, { version: 0, pinned: next() < 0.3, description: `${name} tool` })
      if (change === "remove" && state !== undefined) space?.tools.delete(name)
      if (change === "rename" && state !== undefined) {
        space?.tools.delete(name)
        space?.tools.set(`${name}_v${step}`, state)
      }
      if (change === "pin" && state !== undefined) state.pinned = !state.pinned
      if (change === "signature" && state !== undefined) state.version += 1
      if (change === "description" && state !== undefined) state.description = `${name} ${step}\nline ${step}`
      if (change === "namespace" && root.nested.has(top)) root.nested.delete(top)
      else if (change === "namespace")
        root.nested.set(top, {
          ...(next() < 0.5 ? { description: `${top} tools` } : {}),
          tools: new Map([[name, { version: 0, pinned: next() < 0.3, description: name }]]),
          nested: new Map(),
        })
      if (change === "namespace-description" && root.nested.has(top)) {
        const target = root.nested.get(top)!
        target.description = next() < 0.3 ? undefined : `${top} ${step}`
      }
      if (change === "nested" && root.nested.has(top)) {
        const parent = root.nested.get(top)!
        if (parent.nested.has("session") && next() < 0.5) parent.nested.delete("session")
        else
          parent.nested.set("session", {
            ...(next() < 0.5 ? { description: `Sessions ${step}` } : {}),
            tools: new Map([["move", { version: step, pinned: next() < 0.5, description: "Move." }]]),
            nested: new Map(),
          })
      }
      if (change === "burst")
        for (const index of Array.from({ length: 50 }, (_, item) => item))
          root.tools.set(`burst_${step}_${index}`, { version: 0, pinned: false, description: "Burst." })
      if (change === "clear" && next() < 0.3) {
        root.tools.clear()
        root.nested.clear()
      }
      if (change === "header")
        header = CodeModeCatalog.header.replace("# Code Mode\n\n", `# Code Mode\n\nDeploy ${step}.\n\n`)
      // A client that detaches and attaches again between two steps.
      const detached = change === "detach" ? root.nested.get(top) : undefined
      if (detached !== undefined) root.nested.delete(top)

      const snapshot = () => ({ current: build(), expected: signatures(root, "") })
      const steps = detached === undefined ? [snapshot()] : [snapshot(), (root.nested.set(top, detached), snapshot())]
      for (const { current, expected } of steps) {
        const context = `seed ${seed}, step ${step}, ${change} ${top}.${name}`
        const text = CodeModeInstructions.update(previous, current)
        const same =
          JSON.stringify(previous.blocks) === JSON.stringify(current.blocks) &&
          (previous.header === current.header || current.blocks.length === 0)
        // Nothing is said exactly when nothing visible changed.
        expect({ context, silent: text === undefined }).toEqual({ context, silent: same })
        counts.steps += 1
        if (
          text !== undefined &&
          previous.blocks.length > 0 &&
          current.blocks.length > 0 &&
          previous.header === current.header
        ) {
          counts.updates += 1
          if (text.includes("supersedes the previous Code Mode tool catalog")) counts.replacements += 1
        }
        read(belief, text ?? "")
        const fresh: Belief = new Map()
        const rendered = CodeModeInstructions.render(current)
        read(fresh, rendered)
        expect({ context, belief: sorted(belief) }).toEqual({ context, belief: sorted(fresh) })
        expect({ context, blocks: sorted(fresh) }).toEqual({
          context,
          blocks: sorted(new Map(current.blocks.map((block) => [block.id, block.text]))),
        })
        // Only pinned tools are shown with a signature.
        for (const [signature, listed] of expected)
          expect({ context, signature, listed: rendered.includes(signature) }).toEqual({ context, signature, listed })
        previous = current
      }
    }
  }
  // Most updates must be deltas; a replacement restates everything and would hide a missing delta.
  expect(counts.replacements / counts.updates).toBeLessThan(0.1)
})
