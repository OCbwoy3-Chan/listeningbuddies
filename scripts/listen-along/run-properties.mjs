import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const tmp = mkdtempSync(join(tmpdir(), 'listen-along-'))
try {
  const executable = join(tmp, process.platform === 'win32' ? 'properties.exe' : 'properties')
  const files = [
    '../../modules/listen-along/ios/EngineTransitions.swift',
    '../../modules/listen-along/ios/EngineReducer.swift',
    './EngineProperties.swift',
  ].map(file => fileURLToPath(new URL(file, import.meta.url)))
  const compile = spawnSync('swiftc', [...files, '-o', executable], { stdio: 'inherit' })
  if (compile.error) throw compile.error
  if (compile.status !== 0) process.exitCode = compile.status ?? 1
  else {
    const test = spawnSync(executable, { stdio: 'inherit' })
    if (test.error) throw test.error
    process.exitCode = test.status ?? 1
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
