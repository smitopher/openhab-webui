import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import en from '@/assets/i18n/setup-wizard/en.json'
import { ApiError } from '@/js/hey-api'
import {
  showEncryptPasswordsDialog,
  showHttpsNeededDialog,
  showKeyActionDialog,
  showOpenBaoLoginDialog,
  showRecoveryKeyDialog
} from '@/js/secrets-dialogs'

let dialog
// a dialog like that of Framework7: it has the content on the page and tells when it closes
const create = vi.hoisted(() => vi.fn())
vi.mock('framework7-vue', () => ({ f7: { dialog: { create } } }))

const fill = (values) =>
  Object.entries(values).forEach(([name, value]) => {
    dialog.el.querySelector(`input[name="${name}"]`).value = value
  })
const click = async (text) => {
  const button = dialog.params.buttons.find((b) => b.text === text)
  button.onClick?.()
  if (button.close !== false) dialog.close()
  await flushPromises()
}
const problem = () => dialog.el.querySelector('[role="alert"]').textContent

beforeEach(() => {
  create.mockReset()
  create.mockImplementation((params) => {
    const el = document.createElement('div')
    el.innerHTML = params.content
    dialog = { el, params, open: vi.fn(), close: vi.fn(() => params.on.closed()) }
    return dialog
  })
})

describe('showOpenBaoLoginDialog', () => {
  const LOGIN = { userName: 'alice', newPassword: 'test-one', repeated: 'test-one', password: 'pw' }

  it('saves only a complete login', async () => {
    const save = vi.fn().mockResolvedValue()
    const result = showOpenBaoLoginDialog(save)
    for (const [wrong, reason] of [
      [{ userName: 'Alice Smith' }, 'lowercase'],
      [{ newPassword: '' }, 'Enter a password'],
      [{ repeated: 'other' }, 'different'],
      [{ password: '' }, 'openHAB password']
    ]) {
      fill({ ...LOGIN, ...wrong })
      await click('Save')
      expect(problem()).toContain(reason)
    }
    expect(save).not.toHaveBeenCalled()

    fill(LOGIN)
    await click('Save')
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userName: 'alice', newPassword: 'test-one', password: 'pw' }))
    expect(await result).toBe('alice')
  })

  it('stays open with the reason of the server', async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError('failed', new Response(JSON.stringify({ error: { message: 'Your openHAB password is wrong' } }), { status: 403 }))
      )
      .mockResolvedValueOnce()
    const result = showOpenBaoLoginDialog(save)
    fill(LOGIN)
    await click('Save')
    expect(problem()).toBe('Your openHAB password is wrong')
    expect(dialog.close).not.toHaveBeenCalled()
    await click('Save')
    expect(await result).toBe('alice')
  })

  it('sends a login only once and saves nothing after a cancel', async () => {
    let finish
    const save = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    const result = showOpenBaoLoginDialog(save)
    fill(LOGIN)
    await click('Save')
    await click('Save')
    expect(save).toHaveBeenCalledOnce()
    finish()
    expect(await result).toBe('alice')

    const cancelled = showOpenBaoLoginDialog(save)
    await click('Cancel')
    expect(await cancelled).toBeNull()
    expect(save).toHaveBeenCalledOnce()
  })
})

describe('showKeyActionDialog', () => {
  it('waits for every field', async () => {
    const result = showKeyActionDialog({ title: 'Reset', text: 'Deletes', button: 'Reset', recoveryKey: true, word: 'RESET' })
    await click('Reset')
    expect(problem()).toBe('Enter the recovery key')
    fill({ recoveryKey: ' ABCD ' })
    await click('Reset')
    expect(problem()).toBe('Type RESET to confirm')
    fill({ word: 'RESET' })
    await click('Reset')
    expect(problem()).toBe('Enter your password')
    fill({ password: 'pw' })
    await click('Reset')
    expect(await result).toEqual({ recoveryKey: 'ABCD', password: 'pw' })
  })

  it('returns nothing after a cancel', async () => {
    const result = showKeyActionDialog({ title: 'Show', text: 'Shows', button: 'Show' })
    await click('Cancel')
    expect(await result).toBeNull()
  })
})

describe('showRecoveryKeyDialog', () => {
  it('stays open after a copy, and the button that closes it looks different', async () => {
    const onCopy = vi.fn()
    let closed = false
    const result = showRecoveryKeyDialog('test-key', onCopy, (key) => en[key]).then(() => (closed = true))
    const [copy, saved] = dialog.params.buttons
    expect(copy.cssClass).toBe('dialog-button-outline')
    expect(saved.cssClass).toBeUndefined()
    await click('Copy')
    expect(onCopy).toHaveBeenCalledOnce()
    expect(closed).toBe(false)
    await click('I Have Saved It Offline')
    await result
    expect(closed).toBe(true)
  })

  it('does not tell the user to save a key that is not on the screen', () => {
    void showHttpsNeededDialog(null, (key) => en[key])
    expect(dialog.params.title).toBe('Get your recovery key')
  })
})

describe('showEncryptPasswordsDialog', () => {
  it('tells a no from a cancel', async () => {
    for (const [text, answer] of [
      ['Encrypt', true],
      ['Do Not Encrypt', false],
      ['Cancel', null]
    ]) {
      const result = showEncryptPasswordsDialog()
      await click(text)
      expect(await result).toBe(answer)
    }
  })
})
