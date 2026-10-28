/** Copy for AI reply preview units. Billing is in preview: units are shown, nothing is charged. */

export function unitCount(units: number): string {
  return `${units} ${units === 1 ? 'unit' : 'units'}`
}

/** "1 unit per reply, 5 units per image reply." — the reply price is omitted until it loads. */
export function aiReplyPriceText(units: number | null, imageUnits: number): string {
  const image = `${unitCount(imageUnits)} per image reply`
  return units === null ? `${image}. ` : `${unitCount(units)} per reply, ${image}. `
}

/** Unit line under an AI reply bubble; an image reply says so, because it costs more. */
export function aiReplyUnitsLabel(units: number, image: boolean): string {
  return `${image ? 'Image reply · ' : ''}${unitCount(units)} · Preview, not charged`
}
