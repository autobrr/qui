const { writeFile } = require("node:fs/promises")
const { chromium } = require("playwright")

const [url, posterPath, cardPath] = process.argv.slice(2)

async function capture(context, width, height) {
  const page = await context.newPage()
  await page.setViewportSize({ width, height })
  await page.goto(url)
  await page.waitForTimeout(5000)
  const shot = await page.screenshot()
  await page.close()
  return shot
}

async function frame(context, shot, path) {
  const page = await context.newPage()
  await page.setViewportSize({ width: 1200, height: 630 })
  await page.setContent(`<body style="margin:0;background:transparent">
    <div id="card" style="box-sizing:border-box;width:1200px;height:630px;padding:40px">
      <img src="data:image/png;base64,${shot.toString("base64")}" style="display:block;width:100%;height:100%;border:1px solid rgba(255,255,255,0.14);border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,0.45)">
    </div>
  </body>`)
  await page.locator("#card").screenshot({ path, omitBackground: true })
  await page.close()
}

async function main() {
  const browser = await chromium.launch()
  const context = await browser.newContext({ deviceScaleFactor: 2, colorScheme: "dark", locale: "en-US" })
  await context.addInitScript(() => {
    localStorage.setItem("theme", "dark")
    localStorage.setItem("color-theme", "meridian")
  })
  await writeFile(posterPath, await capture(context, 1800, 1080))
  await frame(context, await capture(context, 1800, 884), cardPath)
  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
