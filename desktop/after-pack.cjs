/**
 * Prune unused Chromium locale .pak files to reduce desktop installer & disk size (~45MB saved).
 * Keeps only zh-CN and en-US.
 */
const fs = require('fs')
const path = require('path')

exports.default = async function afterPack(context) {
  const localesDir = path.join(context.appOutDir, 'locales')
  if (!fs.existsSync(localesDir)) return
  const keep = new Set(['zh-CN.pak', 'en-US.pak'])
  let removed = 0
  for (const file of fs.readdirSync(localesDir)) {
    if (file.endsWith('.pak') && !keep.has(file)) {
      fs.unlinkSync(path.join(localesDir, file))
      removed += 1
    }
  }
  console.log(`  • afterPack: pruned ${removed} unused Chromium locale packs (kept zh-CN, en-US)`)
}
