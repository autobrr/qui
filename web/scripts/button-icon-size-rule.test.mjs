import { RuleTester } from "eslint"
import { describe, it } from "node:test"

import { buttonIconSize } from "./button-icon-size-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
})

const useSize = [{ messageId: "useSize" }]

tester.run("button-icon-size", buttonIconSize, {
  valid: [
    "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><RefreshCw className=\"size-3\" /></Button>",
    "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><RefreshCw className={cn(\"size-3.5\", spinning && \"animate-spin\")} /></Button>",
    "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><RefreshCw className=\"mr-2\" /></Button>",
    "import { RefreshCw } from \"lucide-react\"\nconst view = <button><RefreshCw className=\"h-3 w-3\" /></button>",
    "import { Badge } from \"@/components/ui/badge\"\nimport { Skeleton } from \"@/components/ui/skeleton\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><Badge className=\"h-4\" /><Skeleton className=\"h-4 w-4\" /><span className=\"h-2 w-2\" /></Button>",
    "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst Field = ({ Button }) => <Button><RefreshCw className=\"h-3 w-3\" /></Button>",
  ],
  invalid: [
    {
      code: "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><RefreshCw className=\"h-3 w-3\" /></Button>",
      errors: useSize,
    },
    {
      code: "import { RefreshCw } from \"lucide-react\"\nimport { Button as ActionButton } from \"@/components/ui/button\"\nconst view = <ActionButton><RefreshCw className={cn(\"h-3.5 w-3.5\", busy && \"animate-spin\")} /></ActionButton>",
      errors: useSize,
    },
    {
      code: "import { ExternalLink } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button asChild><a href=\"/x\"><ExternalLink className=\"sm:h-3 sm:w-3\" /></a></Button>",
      errors: useSize,
    },
    {
      code: "import { RefreshCw } from \"lucide-react\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><RefreshCw className={compact ? \"h-3 w-3\" : \"size-4\"} /></Button>",
      errors: useSize,
    },
    {
      code: "import { ProviderIcon } from \"./ProviderIcon\"\nimport { Button } from \"@/components/ui/button\"\nconst view = <Button><ProviderIcon className=\"h-3.5 w-3.5\" /></Button>",
      errors: useSize,
    },
    {
      code: "import { Button } from \"@/components/ui/button\"\nconst view = <Button><svg className=\"h-3 w-3\" /></Button>",
      errors: useSize,
    },
  ],
})
