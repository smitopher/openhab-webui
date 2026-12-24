import { f7 } from 'framework7-vue'
import escape from 'lodash/escape'

import { showAlertDialog } from '@/js/dialog-promises'
import { CanceledError, getServerErrorMessage } from '@/js/secrets'

const OPENHAB_PASSWORD = 'Your openHAB password'

/**
 * Shows the error of a server as plain text. If the user stopped the action, it shows nothing.
 */
export async function showErrorDialog(err: unknown, title: string): Promise<void> {
  if (err instanceof CanceledError) return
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
  /** Translated labels */
  labels?: { cancel: string; password: string; passwordMissing: string }
}

interface DialogField {
  name: string
  label: string
  type: 'text' | 'password'
  autocomplete: string
}

interface FieldsDialogOptions {
  title: string
  /** What happens, as plain text */
  text: string
  button: string
  color?: string
  cancel?: string
  fields: DialogField[]
  /** Checks or sends the values. The dialog stays open and shows the returned problem, and closes without one. */
  submit: (values: Record<string, string>) => string | Promise<string>
}

/**
 * Asks for the values of some text fields. The dialog stays open until the values are accepted.
 *
 * @returns the accepted values, or `null` if the user cancels
 */
// oxlint-disable-next-line typescript/promise-function-async
function showFieldsDialog({
  title,
  text,
  button,
  color,
  cancel,
  fields,
  submit
}: FieldsDialogOptions): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    let accepted: Record<string, string> | null = null
    let submitting = false
    const dialog = f7.dialog.create({
      title,
      text: escape(text),
      content:
        fields
          .map(
            ({ name, label, type, autocomplete }) =>
              `<div class="dialog-input-field input" style="margin-top: 8px">
       <input type="${type}" name="${name}" class="dialog-input" placeholder="${escape(label)}" aria-label="${escape(label)}"
         autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false">
     </div>`
          )
          .join('') + '<div class="text-color-red" role="alert" style="margin-top: 8px"></div>',
      buttons: [
        { text: cancel ?? 'Cancel', color: 'gray', keyCodes: [27], close: true },
        { text: button, color, keyCodes: [13], close: false, onClick: () => void run() }
      ],
      destroyOnClose: true,
      on: {
        opened: () => dialog.el.querySelector('input')?.focus(),
        closed: () => resolve(accepted)
      }
    })
    const run = async () => {
      if (submitting) return
      submitting = true
      const values = Object.fromEntries(
        fields.map(({ name }) => [name, dialog.el.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value ?? ''])
      )
      const problem = await submit(values)
      submitting = false
      const alert = dialog.el?.querySelector('[role="alert"]')
      if (alert) alert.textContent = problem
      if (problem) return
      accepted = values
      dialog.close()
    }
    dialog.open()
  })
}

/**
 * Asks for the password of the user, and optionally for a recovery key and a confirmation word. The dialog stays open until every field is
 * complete.
 *
 * @returns the answers, or `null` if the user cancels
 */
export async function showKeyActionDialog({
  title,
  text,
  button,
  recoveryKey,
  word,
  labels
}: KeyActionOptions): Promise<KeyActionAnswers | null> {
  const fields: DialogField[] = []
  if (recoveryKey) fields.push({ name: 'recoveryKey', label: 'Recovery key', type: 'text', autocomplete: 'off' })
  if (word) fields.push({ name: 'word', label: `Type ${word} to confirm`, type: 'text', autocomplete: 'off' })
  fields.push({ name: 'password', label: labels?.password ?? OPENHAB_PASSWORD, type: 'password', autocomplete: 'current-password' })
  const values = await showFieldsDialog({
    title,
    text,
    button,
    color: word ? 'red' : undefined,
    cancel: labels?.cancel,
    fields,
    submit: (entered) => {
      if (recoveryKey && !entered.recoveryKey.trim()) return 'Enter the recovery key'
      if (word && entered.word.trim() !== word) return `Type ${word} to confirm`
      return entered.password ? '' : (labels?.passwordMissing ?? 'Enter your password')
    }
  })
  return values && { recoveryKey: values.recoveryKey?.trim() ?? '', password: values.password }
}

/** A user of the web UI of OpenBao, and the openHAB password that confirms the change */
export interface OpenBaoLogin {
  userName: string
  newPassword: string
  password: string
}

/** Why a login cannot be saved, or an empty text */
export function getLoginProblem({ userName, newPassword, repeated, password }: OpenBaoLogin & { repeated: string }): string {
  // the server has the same rule
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(userName))
    return 'Enter a user name with lowercase letters, digits, dots, hyphens and underscores'
  if (!newPassword) return 'Enter a password for OpenBao'
  if (newPassword !== repeated) return 'The two OpenBao passwords are different'
  return password ? '' : 'Enter your openHAB password'
}

/**
 * Asks for a user name and a password for the web UI of OpenBao, and saves them. The dialog stays open if that fails.
 *
 * @param save sends the login to the server
 * @returns the name of the saved user, or `null` if the user cancels
 */
export async function showOpenBaoLoginDialog(save: (login: OpenBaoLogin) => Promise<void>): Promise<string | null> {
  const values = await showFieldsDialog({
    title: 'Login for OpenBao',
    text: 'This user can read, change and delete the secrets of openHAB in the web UI of OpenBao. A user who exists gets the new password.',
    button: 'Save',
    fields: [
      { name: 'userName', label: 'User name for OpenBao', type: 'text', autocomplete: 'off' },
      { name: 'newPassword', label: 'New password for OpenBao', type: 'password', autocomplete: 'new-password' },
      { name: 'repeated', label: 'New password again', type: 'password', autocomplete: 'new-password' },
      { name: 'password', label: OPENHAB_PASSWORD, type: 'password', autocomplete: 'current-password' }
    ],
    submit: async (entered) => {
      const login = {
        userName: entered.userName.trim(),
        newPassword: entered.newPassword,
        repeated: entered.repeated,
        password: entered.password
      }
      const problem = getLoginProblem(login)
      if (problem) return problem
      try {
        await save(login)
        return ''
      } catch (err) {
        return await getServerErrorMessage(err)
      }
    }
  })
  return values && values.userName.trim()
}

/**
 * Asks once whether openHAB encrypts passwords.
 *
 * @returns the decision, or `null` if the user cancels
 */
// oxlint-disable-next-line typescript/promise-function-async
export function showEncryptPasswordsDialog(): Promise<boolean | null> {
  return new Promise((resolve) => {
    let answer: boolean | null = null
    const choose = (value: boolean) => () => {
      answer = value
    }
    f7.dialog
      .create({
        title: 'Encrypt passwords from now on?',
        text: 'openHAB can encrypt the passwords of Things and channels when you save them, so that a copy of your configuration does not reveal them. You can change this in Settings → Secrets.',
        verticalButtons: true,
        destroyOnClose: true,
        buttons: [
          { text: 'Encrypt', onClick: choose(true) },
          { text: 'Do Not Encrypt', onClick: choose(false) },
          { text: 'Cancel', color: 'gray', keyCodes: [27] }
        ],
        on: { closed: () => resolve(answer) }
      })
      .open()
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
 * Asks whether to use a key that no hardware protects.
 */
export async function showSoftwareKeyDialog(): Promise<boolean> {
  return await showConfirmationWordDialog(
    'NOT SECURE',
    'No hardware protects a software key. Anyone with a copy of the user data of openHAB, a backup included, can read every secret. Use it only if you accept this.',
    'INSECURE'
  )
}

type Translate = (key: string) => string

/** Why and how to save the recovery key */
const recoveryKeyReason = (t: Translate) =>
  ['where', 'why', 'secret'].map((name) => `<p style="text-align: start">${escape(t('setupwizard.recoverykey.' + name))}</p>`)

/**
 * Shows a recovery key and why to save it offline. Only the button closes the dialog, because the server does not return the key again.
 *
 * @param onCopy copies the key to the clipboard
 */
// oxlint-disable-next-line typescript/promise-function-async
export function showRecoveryKeyDialog(recoveryKey: string, onCopy: () => void, t: Translate): Promise<void> {
  const [where, why, secret] = recoveryKeyReason(t)
  return new Promise((resolve) => {
    f7.dialog
      .create({
        title: escape(t('setupwizard.recoverykey.title')),
        content: `${where}<p class="recovery-key" style="font-family: monospace; font-size: 16px; line-height: 1.8; user-select: all; word-break: break-word">${escape(recoveryKey)}</p>${why}${secret}`,
        closeByBackdropClick: false,
        destroyOnClose: true,
        cssClass: 'recovery-key-dialog',
        verticalButtons: true,
        buttons: [
          // the button that closes the dialog must look different, because the key is gone after it
          { text: escape(t('setupwizard.recoverykey.copy')), cssClass: 'dialog-button-outline', close: false, onClick: onCopy },
          { text: escape(t('setupwizard.recoverykey.saved')), bold: true }
        ],
        on: { closed: () => resolve() }
      })
      .open()
  })
}

/**
 * Explains that the server does not send the recovery key over a connection that others can read.
 *
 * @param httpsUrl the address of the Secrets page over HTTPS, or `null` if the server has none
 */
// oxlint-disable-next-line typescript/promise-function-async
export function showHttpsNeededDialog(httpsUrl: string | null, t: Translate): Promise<void> {
  const [, why] = recoveryKeyReason(t)
  const how = `<p style="text-align: start">${escape(t('setupwizard.recoverykey.' + (httpsUrl ? 'https' : 'noHttps')))}</p>`
  return new Promise((resolve) => {
    f7.dialog
      .create({
        title: escape(t('setupwizard.recoverykey.titleBefore')),
        content: why + how,
        destroyOnClose: true,
        verticalButtons: true,
        buttons: [
          ...(httpsUrl
            ? [
                {
                  text: escape(t('setupwizard.recoverykey.openHttps')),
                  onClick: () => void window.open(httpsUrl, '_blank', 'noopener')
                }
              ]
            : []),
          { text: escape(t('setupwizard.recoverykey.later')), color: 'gray', keyCodes: [27] }
        ],
        on: { closed: () => resolve() }
      })
      .open()
  })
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
