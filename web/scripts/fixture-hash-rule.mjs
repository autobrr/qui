const otherHashWords = ["field", "key", "password", "patterns", "pseudo", "release", "short", "title", "user"]
const infohash = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const hexOnly = /^[0-9a-f]*$/i
const addressKeys = new Set(["pathname", "href"])

function namesTorrentHash(name) {
  if (typeof name !== "string") return false
  const plain = name.toLowerCase().replaceAll("_", "").replace(/v[12]$/, "")
  const owner = plain.endsWith("hashes") ? plain.slice(0, -6) : plain.endsWith("hash") ? plain.slice(0, -4) : null
  return owner !== null && !otherHashWords.some(word => owner.endsWith(word))
}

function keyName(node) {
  if (node.computed) return undefined
  if (node.key.type === "Identifier") return node.key.name
  if (node.key.type === "Literal" && typeof node.key.value === "string") return node.key.value
  return undefined
}

function rejects(text) {
  return text !== "" && !text.startsWith("#") && !/\s/.test(text) && !infohash.test(text)
}

function rejectedText(node) {
  if (node.type === "Literal" && typeof node.value === "string") {
    return rejects(node.value) ? node.value : undefined
  }
  if (node.type !== "TemplateLiteral") return undefined
  const parts = node.quasis.map(quasi => quasi.value.cooked ?? "")
  if (node.expressions.length === 0) return rejects(parts[0]) ? parts[0] : undefined
  return !parts[0].startsWith("#") && parts.some(part => !hexOnly.test(part)) ? parts.join("${…}") : undefined
}

function isAddress(object) {
  return object.properties.some(property => property.type === "Property" && addressKeys.has(keyName(property)))
}

export const fixtureHash = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      notHex: "\"{{text}}\" is not a torrent hash. A fixture hash is 40 or 64 hex characters, as \"a\".repeat(40) or index.toString(16).padStart(40, \"0\"). The backend rejects any other string (infohash.Parse), so a route that a mock hides would fail on it. A name that holds another kind of hash gets its word in otherHashWords of web/scripts/fixture-hash-rule.mjs.",
    },
  },
  create(context) {
    function check(value) {
      if (!value) return
      const elements = value.type === "ArrayExpression" ? value.elements : [value]
      for (const element of elements) {
        if (!element) continue
        const text = rejectedText(element)
        if (text !== undefined) context.report({ node: element, messageId: "notHex", data: { text } })
      }
    }
    return {
      Property(node) {
        if (node.parent.type !== "ObjectExpression" || isAddress(node.parent)) return
        if (namesTorrentHash(keyName(node))) check(node.value)
      },
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && namesTorrentHash(node.id.name)) check(node.init)
      },
    }
  },
}
