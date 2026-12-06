/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import App from "./App.tsx"
import { authUserQuery } from "@/hooks/useAuth"
import { keepDocumentAtTop } from "@/lib/document-scroll"
import { setupLaunchQueueConsumer } from "@/lib/launch-queue"
import { adoptBootShell, dropBootShell } from "@/lib/loading-handoff"
import { markArrivalAfterReload } from "@/lib/page-version"
import { queryClient } from "@/lib/query-client"
import { initializePWANativeTheme } from "@/utils/pwaNativeTheme"
import { initializeTheme } from "@/utils/theme"
import { initI18n } from "./i18n"
import { setupPWAAutoUpdate } from "./pwa"
import { router } from "./router"
import "./index.css"

markArrivalAfterReload()
setupLaunchQueueConsumer()
keepDocumentAtTop()

void queryClient.prefetchQuery(authUserQuery())
initializeTheme().catch(console.error)

const mount = () => {
  adoptBootShell(document.getElementById("boot-shell"))
  const stopWatchingFirstScreen = router.subscribe("onResolved", () => {
    stopWatchingFirstScreen()
    dropBootShell()
  })
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
  initializePWANativeTheme()
  if (import.meta.env.PROD) {
    setupPWAAutoUpdate()
  }
}

const i18nReady = initI18n()
if (i18nReady instanceof Promise) {
  void i18nReady.finally(mount)
} else {
  mount()
}
