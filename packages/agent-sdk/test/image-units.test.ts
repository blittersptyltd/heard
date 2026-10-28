import { expect, it } from 'vitest'
import { AI_IMAGE_REPLY_UNITS } from '@heard/core'
import { DM_IMAGE_UNITS } from '../src/persona.js'

it('keeps the image reply price shown in the app aligned with the connector demo price', () => {
  expect(AI_IMAGE_REPLY_UNITS).toBe(DM_IMAGE_UNITS)
})
