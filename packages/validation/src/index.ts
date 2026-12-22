/** Shared validation package boundary; schemas are added with feature work. */
export type ValidationResult<T> = { success: true; data: T } | { success: false; issues: string[] };
