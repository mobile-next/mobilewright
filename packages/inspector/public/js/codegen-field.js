// Pure helpers for following a text field across screen captures. No DOM access, so tests can import this module.

// What identifies a text field between captures: its locator code, type, and its bounds except y,
// since the keyboard coming up commonly scrolls the field. Null for an element without a locator.
export function fieldOf(el, locatorCodeOf) {
  const code = locatorCodeOf(el)
  if (!code || !el.bounds) {
    return null
  }
  const { x, width, height } = el.bounds
  return { code, type: el.type, x, width, height }
}

// The element in `elements` that is `field`, or null when none or several match: a field that
// cannot be told apart is treated as lost, as is one on another screen that only shares its locator.
export function findSameField(field, elements, locatorCodeOf) {
  const matches = elements.filter(el => isFillable(el) && isSameField(field, fieldOf(el, locatorCodeOf)))
  return matches.length === 1 ? matches[0] : null
}

function isFillable(el) {
  return Boolean(el.isEditable && el.isVisible && el.isEnabled !== false && el.bounds && el.bounds.width > 0 && el.bounds.height > 0)
}

// Whether two results of fieldOf() are the same field; false when either is null.
export function isSameField(a, b) {
  return a !== null && b !== null && a.code === b.code && a.type === b.type && a.x === b.x && a.width === b.width && a.height === b.height
}
