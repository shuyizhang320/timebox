const { spawnSync } = require('node:child_process')

const repo = process.env.GH_REPO || 'timebox'
const base = process.env.VITE_BASE || `/${repo}/`
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

const result = spawnSync(npm, ['run', 'build'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, VITE_BASE: base },
})

process.exit(result.status ?? 1)
