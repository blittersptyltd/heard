import { describe, expect, it } from 'vitest'
import { AI_IMAGE_REPLY_UNITS } from '@heard/core'
import { aiReplyPriceText, aiReplyUnitsLabel } from './ai-billing'

describe('AI reply billing copy', () => {
  it('shows the reply and image reply prices together', () => {
    expect(aiReplyPriceText(1, AI_IMAGE_REPLY_UNITS)).toBe(
      '1 unit per reply, 5 units per image reply. ',
    )
    expect(aiReplyPriceText(12, 1)).toBe('12 units per reply, 1 unit per image reply. ')
  })

  it('still shows the fixed image price while the listing price loads', () => {
    expect(aiReplyPriceText(null, 5)).toBe('5 units per image reply. ')
  })

  it('labels image reply bubbles', () => {
    expect(aiReplyUnitsLabel(1, false)).toBe('1 unit · Preview, not charged')
    expect(aiReplyUnitsLabel(5, true)).toBe('Image reply · 5 units · Preview, not charged')
  })
})
