export type ImportLineStatus = 'valid' | 'error' | 'duplicate'

export type ImportDuplicateSource = 'file' | 'lesson'

export interface ImportPreviewLine {
  lineNumber: number
  raw: string
  spanish: string
  polish: string
  status: ImportLineStatus
  reason: string | null
  duplicateOf: ImportDuplicateSource | null
  /** Lessons that already contain this exact pair; it will be linked, not copied. */
  linkedLessons: number[]
}

export interface ImportCounts {
  valid: number
  invalid: number
  duplicate: number
}

/** Importing never sends anything to Azure; this only reports recordings that can be reused. */
export interface ImportAudioEstimate {
  uniqueTexts: number
  /** New Spanish texts that already have a recording (shared with other lessons). */
  readyRecordings: number
}

export interface ImportPreview {
  lines: ImportPreviewLine[]
  counts: ImportCounts
  audio: ImportAudioEstimate
}

export interface ImportPairInput {
  lineNumber: number
  spanish: string
  polish: string
}

export interface ImportCommitRequest {
  pairs: ImportPairInput[]
}

export interface ImportCommitResult {
  added: number
  skippedDuplicates: number
  linkedFromOtherLessons: number
}

export interface ImportLineError {
  lineNumber: number
  reason: string
}

export const IMPORT_LIMITS = {
  maxFileBytes: 256 * 1024,
  maxPairs: 2000,
  maxSideLength: 300,
} as const
