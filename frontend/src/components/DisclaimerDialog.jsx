import React from 'react'
import * as Dialog from '@radix-ui/react-dialog'

export default function DisclaimerDialog() {
  return <Dialog.Root>
    <Dialog.Trigger asChild><button className="disclaimer-button"><span aria-hidden="true">⚠</span> Important Disclaimer</button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-content disclaimer-dialog">
        <Dialog.Title className="dialog-title">Important Disclaimer</Dialog.Title>
        <Dialog.Description asChild><div className="dialog-description">
          <p>Insight Engine is a showcase. It demonstrates, at a high level, how an app can read a web page, answer questions about it and show the passages it used.</p>
          <p>It isn't meant to handle every way websites are designed to block tools like this one. Some require a sign-in, check that a real person is visiting, or turn away automated tools. When a page can't be read, you'll see a message explaining why.</p>
          <p>For the best results, try an article, a documentation page or a Wikipedia page.</p>
        </div></Dialog.Description>
        <Dialog.Close className="btn-primary dialog-close">OK</Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
