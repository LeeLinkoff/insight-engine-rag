import React from 'react'
import * as Dialog from '@radix-ui/react-dialog'

export default function RelevanceHelp({ score }) {
  const similarity = Number(score)
  const percent = Math.round(similarity * 100)
  return <Dialog.Root>
    <Dialog.Trigger asChild>
      <button type="button" className="relevance-help" aria-label={`About ${percent}% relevance`}>?</button>
    </Dialog.Trigger>
    {/* A body portal escapes the source card's hover transform and stacking context. */}
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay relevance-overlay" />
      <Dialog.Content className="dialog-content relevance-dialog">
        <Dialog.Title className="dialog-title">What does relevance mean?</Dialog.Title>
        <Dialog.Description className="dialog-description">
          Relevance measures how closely this source section matches the meaning of your question. Higher scores mean a closer match.
        </Dialog.Description>
        <p><strong>Why use it?</strong> Like a search engine’s ranking, it helps find the sections most likely to contain the answer, so the model can focus on relevant material. It cannot guarantee that the answer is there.</p>
        <p>For example, a section about refund deadlines would usually match “How long do I have to return this?” more closely than a section about shipping costs, even when it uses different words.</p>
        <p><strong>How is the score calculated?</strong></p>
        <p>The app uses OpenAI embeddings to turn your question and each source section into lists of numbers representing their meaning. It compares those lists using cosine similarity, then multiplies the score by 100 and rounds to the nearest whole percent.</p>
        <p>For this section: {similarity} × 100 ≈ <strong>{percent}% relevance</strong>.</p>
        <p>This score helps rank source sections. It does not measure how much of your question is answered, source quality or factual accuracy. {percent}% relevance does not mean a {percent}% chance that the answer is correct. A high-scoring section can discuss the right topic but still lack the fact you need.</p>
        <Dialog.Close className="btn-secondary">Close</Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
