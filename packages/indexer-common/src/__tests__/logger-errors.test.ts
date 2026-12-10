import { execFileSync } from 'child_process'

// The agent logs through common-ts, whose logger prints an Error's message and stack only
// under the err key. Log from a child process, since the logger writes straight to stdout.
const logErrorUnderErr = (): Record<string, unknown> => {
  const script = `
    const { createLogger } = require('@graphprotocol/common-ts')
    createLogger({ name: 'test', async: false, level: 'info' }).error('failed', {
      err: new Error('boom'),
    })
  `
  const out = execFileSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  return JSON.parse(out.trim().split('\n')[0])
}

describe('Logging an error under err', () => {
  it('prints its message and stack', () => {
    const { err } = logErrorUnderErr()
    expect(err).toMatchObject({ type: 'Error', message: 'boom' })
    expect((err as { stack: string }).stack).toContain('Error: boom')
  })
})
