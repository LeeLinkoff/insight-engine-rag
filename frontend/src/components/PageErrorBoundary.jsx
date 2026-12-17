import React from 'react'
import ErrorDialog from './ErrorDialog.jsx'
import TechnicalInfoButton from './TechnicalInfoDialog.jsx'
import { unexpectedPageFailure } from '../api/client.js'

// Rendering failures use the same page error UI instead of unmounting to a
// blank screen. Only the public error message is retained, never a stack.
export default class PageErrorBoundary extends React.Component {
  state = { failure: null, open: true }
  static getDerivedStateFromError(error) { return { failure: unexpectedPageFailure(error), open: true } }
  render() {
    const { failure, open } = this.state
    if (!failure) return this.props.children
    return <div className="rag-card">
      <p role="alert">{failure.message}</p>
      <TechnicalInfoButton attempts={failure.attempts} small />
      <p><a href={window.location.href}>Reload the app</a></p>
      <ErrorDialog open={open} onOpenChange={value => this.setState({ open: value })} message={failure.message} attempts={failure.attempts} />
    </div>
  }
}
