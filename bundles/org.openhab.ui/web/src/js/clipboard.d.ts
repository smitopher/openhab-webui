interface CopyOptions {
  dialogTitle?: string
  dialogText?: string
  onSuccess?: () => void
  onError?: () => void
}

/** Copies a text to the clipboard. It asks the user to click if the browser does not allow it otherwise. */
export default function copyToClipboard(data: string, options?: CopyOptions): void
