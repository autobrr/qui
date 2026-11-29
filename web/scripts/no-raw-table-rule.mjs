const rawTableTags = new Set(["table", "thead"])
const stickyToken = /(^|\s)sticky(\s|$)/

function containsStickyClass(node) {
  if (!node) return false
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string" && stickyToken.test(node.value)
    case "TemplateLiteral":
      return node.quasis.some((quasi) => stickyToken.test(quasi.value.raw)) ||
        node.expressions.some(containsStickyClass)
    case "JSXExpressionContainer":
      return containsStickyClass(node.expression)
    case "CallExpression":
      return node.arguments.some(containsStickyClass)
    case "ConditionalExpression":
      return containsStickyClass(node.consequent) || containsStickyClass(node.alternate)
    case "LogicalExpression":
      return containsStickyClass(node.left) || containsStickyClass(node.right)
    case "BinaryExpression":
      return containsStickyClass(node.left) || containsStickyClass(node.right)
    case "ArrayExpression":
      return node.elements.some(containsStickyClass)
    default:
      return false
  }
}

export const noRawTable = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      rawTable: "Use Table and TableHeader from @/components/ui/table. For a scrollable table with a pinned header, pass stickyHeader and containerClassName to Table so scrolling, overscroll-y-none, and header stacking live in one container.",
      stickyHeader: "Pass stickyHeader and containerClassName to Table from @/components/ui/table instead of putting sticky on TableHeader.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier") return
        if (rawTableTags.has(node.name.name)) {
          context.report({ node, messageId: "rawTable" })
          return
        }
        if (node.name.name !== "TableHeader") return
        const classAttr = node.attributes.find(
          (attr) => attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier" && attr.name.name === "className"
        )
        if (classAttr && containsStickyClass(classAttr.value)) {
          context.report({ node: classAttr, messageId: "stickyHeader" })
        }
      },
    }
  },
}
