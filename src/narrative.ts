export function extractNarrative(
  documentText: string,
  selectionStart: number,
  selectionEnd: number,
  cursorOffset: number
): string {
  validateOffsets(documentText, selectionStart, selectionEnd, cursorOffset);
  const selected = documentText.slice(selectionStart, selectionEnd).trim();
  if (selected.length > 0) {
    return selected;
  }

  const paragraphStartMarker = documentText.lastIndexOf("\n\n", Math.max(0, cursorOffset - 1));
  const paragraphStart = paragraphStartMarker < 0 ? 0 : paragraphStartMarker + 2;
  const paragraphEndMarker = documentText.indexOf("\n\n", cursorOffset);
  const paragraphEnd = paragraphEndMarker < 0 ? documentText.length : paragraphEndMarker;
  return documentText.slice(paragraphStart, paragraphEnd).trim();
}

function validateOffsets(
  documentText: string,
  selectionStart: number,
  selectionEnd: number,
  cursorOffset: number
): void {
  const offsets = [selectionStart, selectionEnd, cursorOffset];
  if (
    offsets.some((offset) => !Number.isInteger(offset) || offset < 0 || offset > documentText.length) ||
    selectionStart > selectionEnd
  ) {
    throw new RangeError(
      `文本偏移无效：length=${String(documentText.length)}, selection=${String(selectionStart)}-${String(selectionEnd)}, cursor=${String(cursorOffset)}。`
    );
  }
}
