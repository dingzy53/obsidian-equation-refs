/**
 * Pure helpers for deciding when a Reading view section is still waiting on MathJax
 * to render its top-level display equations.
 */

/**
 * How many top-level display equations are expected in a section before MathJax finishes rendering.
 * Returns 0 when the section does not appear to contain top-level display math.
 */
export function expectedDisplayMathCount(sourceBlockCount: number | null, placeholderCount: number): number {
	return Math.max(0, sourceBlockCount ?? 0, placeholderCount);
}

/**
 * Whether a pending section has enough rendered display math elements to attach equation numbers.
 */
export function shouldAttachPendingMath(renderedCount: number, expectedCount: number): boolean {
	return renderedCount >= Math.max(1, expectedCount);
}
