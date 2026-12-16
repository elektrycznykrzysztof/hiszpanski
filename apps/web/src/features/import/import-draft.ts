import type { ImportPairInput, ImportPreview, ImportPreviewLine } from '@hiszpanski/shared'

export interface DraftLine extends ImportPreviewLine {
  skip: boolean
  edited: boolean
}

export function toDraft(preview: ImportPreview): DraftLine[] {
  return preview.lines.map((line) => ({ ...line, skip: line.status === 'duplicate', edited: false }))
}

export function isFixed(line: DraftLine): boolean {
  return line.edited && line.spanish.trim() !== '' && line.polish.trim() !== ''
}

/** Every erroneous line must be fixed or explicitly skipped before saving. */
export function unresolvedErrors(lines: DraftLine[]): DraftLine[] {
  return lines.filter((l) => l.status === 'error' && !l.skip && !isFixed(l))
}

export function pairsToSave(lines: DraftLine[]): ImportPairInput[] {
  return lines
    .filter((l) => !l.skip && (l.status === 'valid' || (l.status === 'error' && isFixed(l))))
    .map((l) => ({ lineNumber: l.lineNumber, spanish: l.spanish, polish: l.polish }))
}
