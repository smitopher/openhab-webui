import { f7 } from 'framework7-vue'
import escape from 'lodash/escape'

import { showAlertDialog } from '@/js/dialog-promises'
import { getServerErrorMessage } from '@/js/secrets'

/**
 * Shows the error of a server as plain text.
 */
export async function showErrorDialog(err: unknown, title: string): Promise<void> {
  await showAlertDialog(escape(await getServerErrorMessage(err)), title)
}

/** The answers of the user. A field that the dialog did not ask for is empty. */
export interface KeyActionAnswers {
  recoveryKey: string
  password: string
}

interface KeyActionOptions {
  title: string
  /** What happens, as plain text */
  text: string
  button: string
  /** Ask for a recovery key */
  recoveryKey?: boolean
  /** The word that the user must type, because the action destroys something */
  word?: string
}

/**
 * Asks for the password of the user, and optionally for a recovery key and a confirmation word. The dialog stays open until every field is
 * complete.
 *
 * @returns the answers, or `null` if the user cancels
 */
// oxlint-disable-next-line typescript/promise-function-async
export function showKeyActionDialog({ title, text, button, recoveryKey, word }: KeyActionOptions): Promise<KeyActionAnswers | null> {
  const field = (name: string, label: string, type: string, autocomplete: string) =>
    `<div class="dialog-input-field input" style="margin-top: 8px">
       <input type="${type}" name="${name}" class="dialog-input" placeholder="${label}" aria-label="${label}"
         autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false">
     </div>`
  return new Promise((resolve) => {
    let answers: KeyActionAnswers | null = null
    const dialog = f7.dialog.create({
      title,
      text: escape(text),
      content:
        (recoveryKey ? field('recoveryKey', 'Recovery key', 'text', 'off') : '') +
        (word ? field('word', `Type ${word} to confirm`, 'text', 'off') : '') +
        field('password', 'Your openHAB password', 'password', 'current-password') +
        '<div class="text-color-red" role="alert" style="margin-top: 8px"></div>',
      buttons: [
        { text: 'Cancel', color: 'gray', keyCodes: [27], close: true },
        { text: button, color: word ? 'red' : undefined, keyCodes: [13], close: false, onClick: () => submit() }
      ],
      destroyOnClose: true,
      on: {
        opened: () => dialog.el.querySelector('input')?.focus(),
        closed: () => resolve(answers)
      }
    })
    const value = (name: string) => dialog.el.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value ?? ''
    const submit = () => {
      let problem = ''
      if (recoveryKey && !value('recoveryKey').trim()) problem = 'Enter the recovery key'
      else if (word && value('word').trim() !== word) problem = `Type ${word} to confirm`
      else if (!value('password')) problem = 'Enter your password'
      dialog.el.querySelector('[role="alert"]')!.textContent = problem
      if (problem) return
      answers = { recoveryKey: value('recoveryKey').trim(), password: value('password') }
      dialog.close()
    }
    dialog.open()
  })
}

/**
 * Asks for a word that confirms a dangerous choice.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function showConfirmationWordDialog(title: string, text: string, word: string): Promise<boolean> {
  return new Promise((resolve) => {
    f7.dialog.prompt(
      `${escape(text)}<br><br>Type <strong>${word}</strong> to continue.`,
      title,
      (answer: string) => {
        if (answer.trim() === word) {
          resolve(true)
        } else {
          void showAlertDialog(`You did not type ${word}, so nothing changed.`, title).then(() => resolve(false))
        }
      },
      () => resolve(false)
    )
  })
}

/**
 * Shows a recovery key. Only a button closes the dialog, because the server does not return the key again.
 *
 * @param onCopy copies the key to the clipboard
 */
export function showRecoveryKeyDialog(recoveryKey: string, onCopy: () => void): void {
  f7.dialog
    .create({
      title: 'Your recovery key',
      text: 'Write it down now and keep it offline. openHAB does not show it again. Anyone with this key and your configuration can read every encrypted password.',
      content: `<p class="recovery-key" style="font-family: monospace; font-size: 16px; line-height: 1.8; user-select: all; word-break: break-word">${escape(recoveryKey)}</p>`,
      closeByBackdropClick: false,
      destroyOnClose: true,
      buttons: [{ text: 'Copy', close: false, onClick: onCopy }, { text: 'I have saved it' }]
    })
    .open()
}

/**
 * Tells the user which passwords a copy of a Thing or channel lost.
 *
 * @param labels the labels of the parameters
 */
export function showEncryptedValuesRemoved(labels: string[]): void {
  if (!labels.length) return
  void showAlertDialog(
    `An encrypted password works only where it was saved. Enter these again for the copy: ${escape(labels.join(', '))}`,
    'Enter the passwords again'
  )
}
