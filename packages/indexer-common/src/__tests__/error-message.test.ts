import { errorMessage } from '../utils'

describe('errorMessage', () => {
  it("returns an Error's message", () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
  })

  it('returns a decoded revert reason unchanged', () => {
    expect(errorMessage('AllocationManagerAllocationExists(0x01)')).toBe(
      'AllocationManagerAllocationExists(0x01)',
    )
  })
})
